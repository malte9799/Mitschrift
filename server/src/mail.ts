/** Versand der Anmeldecodes. Hinter einer kleinen Schnittstelle, damit sich der Anbieter tauschen lässt. */

export interface Mailer {
  sendOtp(to: string, code: string, purpose?: OtpPurpose): Promise<void>;
  /** Hinweis an das Konto: Es wurde ein neuer Passkey zum Anmelden hinzugefügt. */
  sendPasskeyAdded(to: string, at: number): Promise<void>;
  /** Hinweis an den Besitzer: Die Bereiche werden zum angegebenen Zeitpunkt gelöscht, wenn kein Abo mehr besteht. */
  sendDeletionWarning(to: string, deleteAt: number): Promise<void>;
  /** Einladung zu einer geteilten Notiz oder einem Ordner. Enthält weder Schlüssel noch Inhalt. */
  sendShareInvite(to: string, opts: { from: string; kind: 'note' | 'folder'; accountExists: boolean; shareId: string; origin: string }): Promise<void>;
}

/** Wofür der Code gilt: Anmelden, Bestätigen der aktuellen Adresse (erster Schritt beim Wechsel) oder der neuen Adresse (zweiter Schritt). */
export type OtpPurpose = 'sign-in' | 'current-email' | 'new-email';

export interface MailEnv {
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}

export function otpMail(code: string, purpose: OtpPurpose = 'sign-in') {
  const ignore =
    purpose === 'sign-in'
      ? 'Wenn du dich nicht anmelden wolltest, kannst du diese Mail ignorieren.'
      : purpose === 'current-email'
        ? 'Du (oder jemand in deinem angemeldeten Konto) möchte die E-Mail-Adresse von Mitschrift ändern. Wenn du das nicht warst, gib den Code niemals weiter und melde dich in Mitschrift unter Einstellungen von allen Geräten ab.'
        : 'Damit wird diese Adresse als neue Adresse für dein Mitschrift-Konto bestätigt. Wenn du das nicht angefordert hast, kannst du diese Mail ignorieren.';
  const intro = purpose === 'current-email' ? 'Dein Code zum Bestätigen deiner aktuellen Adresse bei Mitschrift lautet' : 'Dein Code für Mitschrift lautet';
  return {
    subject: `Dein Mitschrift-Code: ${code}`,
    text: `${intro} ${code}.\n\nEr ist 5 Minuten gültig. ${ignore}`,
    html: `<p>${intro}</p><p style="font-size:28px;letter-spacing:4px;font-weight:600">${code}</p><p>Er ist 5 Minuten gültig. ${ignore}</p>`,
  };
}

/** Hinweis nach dem Hinzufügen eines Anmelde-Passkeys (ein Passkey bleibt auch nach dem Beenden aller Sitzungen gültig). */
export function passkeyAddedMail(at: number) {
  const when = new Date(at).toLocaleString('de-DE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Berlin' });
  const body = `Zu deinem Mitschrift-Konto wurde am ${when} (deutsche Zeit) ein neuer Passkey zum Anmelden hinzugefügt.`;
  const hint = 'Warst du das nicht? Dann melde dich an und entferne den Passkey in Mitschrift unter Einstellungen → Konto → Anmelden mit Passkey, und beende die anderen Sitzungen.';
  return {
    subject: 'Neuer Passkey zum Anmelden hinzugefügt',
    text: `${body}\n\n${hint}`,
    html: `<p>${body}</p><p>${hint}</p>`,
  };
}

export function deletionWarningMail(deleteAt: number) {
  const date = new Date(deleteAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' });
  const body = `Dein Mitschrift-Abo ist beendet. Deine Sync-Bereiche und Freigaben sind seitdem pausiert und werden am ${date} samt allen Inhalten auf dem Server gelöscht, sofern du bis dahin nicht wieder ein Abo abschließt. Lokale Kopien auf deinen Geräten bleiben erhalten.`;
  return {
    subject: 'Mitschrift: Deine Sync-Bereiche werden bald gelöscht',
    text: `${body}\n\nWenn du das nicht möchtest, schließe in Mitschrift unter Einstellungen → Konto ein Abo ab.`,
    html: `<p>${body}</p><p>Wenn du das nicht möchtest, schließe in Mitschrift unter Einstellungen → Konto ein Abo ab.</p>`,
  };
}

/**
 * Name des Absenders für Betreff und Text: kommt vom Konto (frei wählbar), geht an Fremde. Daher ohne Links, Adressen, Zeilenumbrüche und
 * Steuerzeichen, auf 40 Zeichen gekürzt; bleibt nichts übrig, heißt es „Jemand“.
 */
export function safeSenderName(raw: string): string {
  const cleaned = String(raw ?? '')
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\b(?:https?|ftp|mailto):\S*/gi, ' ')
    .replace(/\S*@\S*/g, ' ')
    .replace(/\b\S*\.(?:[a-z]{2,})\S*/gi, ' ')
    .replace(/[<>"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = Array.from(cleaned).slice(0, 40).join('').trim();
  return cut || 'Jemand';
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Einladungsmail: nur Name des Absenders und Art (kein Titel, kein Inhalt, kein Schlüssel). */
export function shareInviteMail(input: { from: string; kind: 'note' | 'folder'; accountExists: boolean; shareId: string; origin: string }) {
  const o = { ...input, from: safeSenderName(input.from) };
  const what = o.kind === 'folder' ? 'einen Ordner' : 'eine Notiz';
  const link = o.accountExists ? `${o.origin}/s/${o.shareId}` : o.origin;
  const body = o.accountExists
    ? `${o.from} hat ${what} mit dir geteilt. Öffne Mitschrift und melde dich an: Du findest sie unter „Mit mir geteilt“.`
    : `${o.from} hat ${what} mit dir geteilt. Leg dafür ein kostenloses Konto in Mitschrift an, mit derselben E-Mail-Adresse wie diese. Ein Abo brauchst du nicht. Sobald du angemeldet bist, findest du sie unter „Mit mir geteilt“.`;
  const note = 'Die Notiz bleibt Ende-zu-Ende-verschlüsselt: Diese Mail enthält keinen Inhalt und keinen Schlüssel.';
  return {
    subject: `${o.from} hat ${what} mit dir geteilt`,
    text: `${body}\n\n${link}\n\n${note}`,
    html: `<p>${esc(body)}</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>${note}</p>`,
  };
}

export function createMailer(env: MailEnv, fetchFn: typeof fetch = fetch): Mailer {
  if (!env.RESEND_API_KEY) {
    // Entwicklung: kein Versand, der Code steht im Log von `wrangler dev`.
    return {
      async sendOtp(to, code) {
        console.log(`[Mitschrift] Anmeldecode für ${to}: ${code}`);
      },
      async sendPasskeyAdded(to, at) {
        console.log(`[Mitschrift] Neuer Passkey für ${to} am ${new Date(at).toISOString()}`);
      },
      async sendDeletionWarning(to, deleteAt) {
        console.log(`[Mitschrift] Löschwarnung für ${to}: ${new Date(deleteAt).toISOString()}`);
      },
      async sendShareInvite(to, o) {
        console.log(`[Mitschrift] Einladung zum Teilen für ${to} von ${o.from} (${o.kind}, Konto ${o.accountExists ? 'vorhanden' : 'fehlt'}): ${shareInviteMail(o).text.split('\n')[0]}`);
      },
    };
  }
  const key = env.RESEND_API_KEY;
  const send = async (to: string, mail: { subject: string; text: string; html: string }) => {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM ?? 'Mitschrift <anmelden@notes.maltee.dev>', to: [to], ...mail }),
    });
    if (!res.ok) throw new Error(`Mailversand fehlgeschlagen (${res.status})`);
  };
  return {
    sendOtp: (to, code, purpose) => send(to, otpMail(code, purpose)),
    sendPasskeyAdded: (to, at) => send(to, passkeyAddedMail(at)),
    sendDeletionWarning: (to, deleteAt) => send(to, deletionWarningMail(deleteAt)),
    sendShareInvite: (to, o) => send(to, shareInviteMail(o)),
  };
}
