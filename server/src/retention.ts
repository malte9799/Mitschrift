/**
 * Täglicher Aufräum-Lauf (Cron Trigger, `scheduled` in index.ts). Löscht, was die Datenschutzerklärung zu löschen verspricht:
 *  1. Bereiche, deren Besitzer seit mehr als 90 Tagen kein Abo mehr hat (beendet oder gekündigt und abgelaufen, nie bei Zahlungsverzug/pausiert) und vorher gewarnt wurde (Durable Object, dann alle D1-Zeilen),
 *  2. abgelaufene Anmeldecodes/E-Mail-Wechsel (`verification`, enthalten E-Mail-Adressen) und Sitzungen,
 *  3. abgelaufene bzw. erledigte Kopplungen, Freigaben, Einladungen, WebSocket-Tickets, Zähler, alte Zahlungsereignisse und widerrufene Link-Freigaben (30 Tage).
 *  Link-Freigaben eines gelöschten Bereichs verschwinden mit ihm (Durable Object je Freigabe, dann D1-Zeilen).
 * Idempotent (ein zweiter Lauf findet nichts mehr) und in kleinen Portionen: was nicht in die Portion passt, kommt am nächsten Tag dran.
 * Reine Funktionen über `Db`; das Löschen im Durable Object und der Mailversand werden hineingereicht (testbar mit festem `now`).
 */
import { isEntitled, getSubscription } from './billing/entitlement';
import { RATE_LIMIT_KEEP_MS } from './pairing';
import { REVOKED_KEEP_MS, shareIdsOfSpace } from './shares';
import { deleteSpaceRowsUnchecked, type Db } from './spaces';

const DAY = 24 * 60 * 60 * 1000;

/** So lange nach dem Ende des Abos bleiben die Bereiche (pausiert, lesbar) erhalten. */
export const RETENTION_DAYS = 90;
export const RETENTION_MS = RETENTION_DAYS * DAY;
/** So viele Tage vor der Löschung geht die Warn-Mail an den Besitzer. */
export const WARNING_DAYS = 14;
/** Kopplungen und Freigaben sind 2 Minuten gültig; erst nach dieser Frist werden sie entfernt. */
export const SHORT_LIVED_GRACE_MS = 60 * 60 * 1000;
export const BILLING_EVENT_KEEP_MS = RETENTION_MS;
/** Grabsteine gelöschter Bereiche (`space_gone`) bleiben ein Jahr, damit lange offline gewesene Geräte den Sync noch sauber ausschalten. */
export const SPACE_GONE_KEEP_MS = 365 * DAY;

/** Pro Lauf höchstens so viele Bereiche (je ein Aufruf des Durable Objects und zwei D1-Anfragen; Free-Plan: 50 Unteranfragen je Aufruf). */
export const SPACE_BATCH = 8;
/** Pro Lauf höchstens so viele kontoeigene Freigaben (je ein Aufruf des Durable Objects und eine D1-Anfrage). */
export const SHARE_BATCH = 8;
/** Pro Lauf höchstens so viele Warn-Mails. */
export const WARNING_BATCH = 10;
/** Pro Tabelle und Lauf höchstens so viele Zeilen (gelöscht wird in Portionen, der Rest kommt am nächsten Tag). */
export const ROW_BATCH = 1000;

export interface RetentionSummary {
  spacesDeleted: number;
  spacesFailed: number;
  /** Freigaben, die dem Konto gehören (nicht einem Bereich) und deren Besitzer kein Abo mehr hat. */
  sharesDeleted: number;
  sharesFailed: number;
  warningsSent: number;
  warningsFailed: number;
  /** Gelöschte Zeilen je Tabelle (nur Zahlen, keine Inhalte). */
  rows: Record<string, number>;
}

export interface RetentionDeps {
  /** Löscht den Speicher des Durable Objects eines Bereichs (`SpaceDO.wipe`). */
  wipeSpace(spaceId: string): Promise<void>;
  /** Leert das Durable Object einer Link-Freigabe (`ShareDO.wipe`); sie verschwinden mit ihrem Bereich. */
  wipeShare?(shareId: string): Promise<void>;
  /** Warn-Mail an den Besitzer; ohne diese Funktion keine Warnungen. */
  warn?(email: string, deleteAt: number): Promise<void>;
}

/** Zeitpunkt, ab dem die 90 Tage laufen: Ende des Abos bzw. der bezahlten Laufzeit. */
const REF_SQL = `CASE WHEN sub.status = 'ended' THEN COALESCE(sub.ended_at, sub.current_period_end, sub.updated_at) ELSE COALESCE(sub.current_period_end, sub.updated_at) END`;
/**
 * Nur Besitzer, deren Abo wirklich vorbei ist: beendet, oder gekündigt mit abgelaufener Laufzeit. Zahlungsverzug und pausiert (beides `past_due`)
 * sowie aktiv/Testzeit nie: dort kann das Abo wieder anspringen. Beta-Zugänge laufen nie ab (Status `active`).
 */
const endedSql = (now: number) => `(sub.status = 'ended' OR (sub.status = 'canceled' AND COALESCE(sub.current_period_end, 0) < ${Math.trunc(now)}))`;
/** Gelöscht wird erst nach der Warnung für genau dieses Abo-Ende, und frühestens `WARNING_DAYS` danach (auch wenn die Frist schon lange um ist). */
const warnedSql = (now: number) => `(sub.deletion_warned_for = ${REF_SQL} AND sub.deletion_warned_at IS NOT NULL AND sub.deletion_warned_at <= ${Math.trunc(now - WARNING_DAYS * DAY)})`;

/** Bereiche, die in dieser Runde dran sind, älteste zuerst. */
async function dueSpaces(db: Db, now: number, limit: number): Promise<{ id: string; owner_id: string }[]> {
  return db.all(
    `SELECT s.id, s.owner_id FROM space s JOIN subscription sub ON sub.user_id = s.owner_id
      WHERE ${endedSql(now)} AND ${warnedSql(now)} AND ${REF_SQL} < ? ORDER BY ${REF_SQL}, s.id LIMIT ?`,
    now - RETENTION_MS,
    limit,
  );
}

/** Löscht in dieser Runde fällige Bereiche. Gibt (gelöscht, fehlgeschlagen) zurück. */
async function deleteDueSpaces(db: Db, deps: RetentionDeps, now: number): Promise<[number, number]> {
  let ok = 0;
  let failed = 0;
  for (const s of await dueSpaces(db, now, SPACE_BATCH)) {
    try {
      // Frisch prüfen: Wer inzwischen wieder abonniert hat (oder wieder im Verzug/pausiert ist), behält alles.
      const sub = await getSubscription(db, s.owner_id);
      if (!sub || isEntitled(sub, now) || !(sub.status === 'ended' || sub.status === 'canceled')) continue;
      // Erst das Durable Object (schließt auch alle Verbindungen), dann D1: ein Wiederholen nach einem Fehler bleibt möglich.
      for (const shareId of await shareIdsOfSpace(db, s.id)) await deps.wipeShare?.(shareId);
      await deps.wipeSpace(s.id);
      await deleteSpaceRowsUnchecked(db, s.id);
      ok++;
    } catch (e) {
      failed++;
      console.error('Aufräumen: Bereich nicht gelöscht', e instanceof Error ? e.message : 'Fehler');
    }
  }
  return [ok, failed];
}

/**
 * Freigaben gehören einem Konto (nicht einem Bereich): Hat der Besitzer seit mehr als 90 Tagen kein gültiges Abo, werden sie samt Personen gelöscht
 * (Durable Object leeren, dann Grabstein, Mitglieder und Zeile). Bereiche mit Altbestand-Freigaben laufen weiter über `deleteDueSpaces`.
 */
async function deleteDueShares(db: Db, deps: RetentionDeps, now: number): Promise<[number, number]> {
  if (!deps.wipeShare) return [0, 0];
  let ok = 0;
  let failed = 0;
  const due = await db.all<{ id: string }>(
    `SELECT s.id FROM share s JOIN subscription sub ON sub.user_id = s.owner_id
      WHERE s.revoked_at IS NULL AND ${endedSql(now)} AND ${warnedSql(now)} AND ${REF_SQL} < ? ORDER BY ${REF_SQL}, s.id LIMIT ?`,
    now - RETENTION_MS,
    SHARE_BATCH,
  );
  for (const s of due) {
    try {
      await deps.wipeShare(s.id);
      await db.batch([
        ['INSERT OR IGNORE INTO share_gone (id, deleted_at) VALUES (?, ?)', s.id, now],
        ['DELETE FROM share_member WHERE share_id = ?', s.id],
        ['DELETE FROM share WHERE id = ?', s.id],
      ]);
      ok++;
    } catch (e) {
      failed++;
      console.error('Aufräumen: Freigabe nicht gelöscht', e instanceof Error ? e.message : 'Fehler');
    }
  }
  return [ok, failed];
}

/**
 * Warn-Mails: Besitzer, deren Bereiche in höchstens 14 Tagen gelöscht werden (oder deren Frist schon um ist, dann wird erst gewarnt und
 * frühestens `WARNING_DAYS` später gelöscht) und die noch nicht (für dieses Abo-Ende) gewarnt wurden.
 */
async function warnOwners(db: Db, deps: RetentionDeps, now: number): Promise<[number, number]> {
  if (!deps.warn) return [0, 0];
  const rows = await db.all<{ user_id: string; ref: number; email: string | null }>(
    `SELECT sub.user_id, ${REF_SQL} AS ref, u.email
       FROM subscription sub JOIN "user" u ON u.id = sub.user_id
      WHERE ${endedSql(now)} AND ${REF_SQL} < ?
        AND (sub.deletion_warned_for IS NULL OR sub.deletion_warned_for <> ${REF_SQL})
        AND (EXISTS (SELECT 1 FROM space s WHERE s.owner_id = sub.user_id) OR EXISTS (SELECT 1 FROM share h WHERE h.owner_id = sub.user_id AND h.revoked_at IS NULL))
      ORDER BY ref LIMIT ?`,
    now - RETENTION_MS + WARNING_DAYS * DAY,
    WARNING_BATCH,
  );
  let ok = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      if (r.email) await deps.warn(r.email, Math.max(r.ref + RETENTION_MS, now + WARNING_DAYS * DAY));
      // Ohne Adresse lässt sich nicht warnen: trotzdem vermerken (sonst käme dieselbe Zeile jeden Tag wieder und die Löschung bliebe ewig aus).
      // Bewusst so entschieden; es wird protokolliert (nur die Konto-ID, keine Adresse).
      if (!r.email) console.warn(`Aufräumen: Konto ${r.user_id} ohne E-Mail-Adresse, Warnung nicht möglich; als gewarnt vermerkt.`);
      await db.all('UPDATE subscription SET deletion_warned_for = ?, deletion_warned_at = ? WHERE user_id = ?', r.ref, now, r.user_id);
      if (r.email) ok++;
    } catch (e) {
      failed++;
      console.error('Aufräumen: Warnung nicht gesendet', e instanceof Error ? e.message : 'Fehler');
    }
  }
  return [ok, failed];
}

/** Löscht höchstens `ROW_BATCH` Zeilen, die `where` erfüllen; liefert die Anzahl. */
async function sweep(db: Db, table: string, where: string, ...params: unknown[]): Promise<number> {
  const rows = await db.all(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${ROW_BATCH}) RETURNING 1`, ...params);
  return rows.length;
}

/** Better Auth speichert Zeiten je nach Adapter als Zahl (ms) oder als ISO-Text; beides vergleichen, ohne dass Text und Zahl vermischt werden. */
const expiredAt = (col: string) => `(CASE WHEN typeof(${col}) IN ('integer', 'real') THEN ${col} < ? ELSE ${col} < ? END)`;

/** Abgelaufene Zeilen der Hilfstabellen. */
async function sweepTables(db: Db, now: number): Promise<Record<string, number>> {
  const iso = new Date(now).toISOString();
  const grace = now - SHORT_LIVED_GRACE_MS;
  const rows: Record<string, number> = {};
  // Anmeldecodes und E-Mail-Wechsel (Bezeichner enthält die Adresse) sowie Sitzungen.
  rows.verification = await sweep(db, 'verification', expiredAt('expiresAt'), now, iso);
  rows.session = await sweep(db, 'session', expiredAt('expiresAt'), now, iso);
  rows.pairing = await sweep(db, 'pairing', 'expires_at < ?', grace);
  rows.app_login = await sweep(db, 'app_login', 'expires_at < ?', grace);
  rows.device_grant = await sweep(db, 'device_grant', 'expires_at < ?', grace);
  rows.ws_ticket = await sweep(db, 'ws_ticket', 'expires_at < ?', now);
  // Eingelöste Einladungen laufen mit den übrigen nach 7 Tagen ab. Hängt noch ein wartendes Mitglied daran, braucht das Besitzer-Gerät das Geheimnis weiter.
  rows.space_invite = await sweep(db, 'space_invite', `expires_at < ? AND token_hash NOT IN (SELECT invite_hash FROM space_member WHERE status = 'pending_key' AND invite_hash IS NOT NULL)`, now);
  rows.rate_limit = await sweep(db, 'rate_limit', 'window_start < ?', now - RATE_LIMIT_KEEP_MS);
  rows.billing_event = await sweep(db, 'billing_event', 'received_at < ?', now - BILLING_EVENT_KEEP_MS);
  // Widerrufene Link-Freigaben (nur noch der Hinweis „widerrufen“ für Besucher).
  rows.space_gone = await sweep(db, 'space_gone', 'deleted_at < ?', now - SPACE_GONE_KEEP_MS);
  // Der Grabstein (`share_gone`) steht schon seit dem Widerruf (und bleibt): die ID wird nie wieder vergeben.
  rows.share = await sweep(db, 'share', 'revoked_at IS NOT NULL AND revoked_at < ?', now - REVOKED_KEEP_MS);
  return rows;
}

export async function runRetention(db: Db, deps: RetentionDeps, now = Date.now()): Promise<RetentionSummary> {
  // Erst warnen, dann löschen: Wer gerade erst in die Frist rutscht, bekommt die Mail vor der Löschung (nie am selben Tag).
  const [warningsSent, warningsFailed] = await warnOwners(db, deps, now);
  const [spacesDeleted, spacesFailed] = await deleteDueSpaces(db, deps, now);
  const [sharesDeleted, sharesFailed] = await deleteDueShares(db, deps, now);
  const rows = await sweepTables(db, now);
  return { spacesDeleted, spacesFailed, sharesDeleted, sharesFailed, warningsSent, warningsFailed, rows };
}

/** Eine Zeile fürs Log: nur Zahlen. */
export function summaryLine(s: RetentionSummary): string {
  const rows = Object.entries(s.rows).map(([t, n]) => `${t}=${n}`).join(' ');
  return `Aufräumen: Bereiche gelöscht=${s.spacesDeleted} (Fehler ${s.spacesFailed}), Freigaben gelöscht=${s.sharesDeleted} (Fehler ${s.sharesFailed}), Warnungen=${s.warningsSent} (Fehler ${s.warningsFailed}), Zeilen: ${rows}`;
}
