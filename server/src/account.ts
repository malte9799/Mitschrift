/**
 * Konto-Verwaltung (Einstellungen → Konto): Bereiche mit Mitgliedern, belegter Platz und die Vorschau fürs Löschen des Kontos.
 * Reine Funktionen über `Db`; den belegten Platz je Bereich liefert das Durable Object (`SpaceDO.usage`), der Worker fügt ihn ein.
 */
import type { MemberStatus, Db, Role } from './spaces';

export interface OverviewMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: MemberStatus;
}

export interface OverviewSpace {
  id: string;
  /** Meine Rolle und mein Status in diesem Bereich. */
  role: Role;
  status: MemberStatus;
  createdAt: number;
  keyVersion: number;
  needsRotation: boolean;
  /** Besitzer: Name und E-Mail (bei eigenen Bereichen ich selbst). */
  owner: { userId: string; name: string; email: string } | null;
  members: OverviewMember[];
}

/** Alle Bereiche des Kontos (eigene und geteilte) mit allen Mitgliedern. Der Platz kommt vom Worker aus den Durable Objects. */
export async function accountOverview(db: Db, userId: string): Promise<OverviewSpace[]> {
  const mine = await db.all<{ space_id: string; role: Role; status: MemberStatus; created_at: number; key_version: number; needs_rotation: number; owner_id: string }>(
    `SELECT m.space_id, m.role, m.status, s.created_at, s.key_version, s.needs_rotation, s.owner_id
       FROM space_member m JOIN space s ON s.id = m.space_id WHERE m.user_id = ? ORDER BY s.created_at, s.id`,
    userId,
  );
  if (!mine.length) return [];
  const marks = mine.map(() => '?').join(',');
  const people = await db.all<{ space_id: string; user_id: string; name: string; email: string; role: Role; status: MemberStatus }>(
    `SELECT m.space_id, m.user_id, u.name, u.email, m.role, m.status
       FROM space_member m JOIN "user" u ON u.id = m.user_id WHERE m.space_id IN (${marks}) ORDER BY m.created_at, m.user_id`,
    ...mine.map((r) => r.space_id),
  );
  return mine.map((r) => {
    const members = people.filter((p) => p.space_id === r.space_id).map((p) => ({ userId: p.user_id, name: p.name, email: p.email, role: p.role, status: p.status }));
    const owner = members.find((m) => m.userId === r.owner_id);
    return {
      id: r.space_id,
      role: r.role,
      status: r.status,
      createdAt: Number(r.created_at),
      keyVersion: Number(r.key_version),
      needsRotation: !!r.needs_rotation,
      owner: owner ? { userId: owner.userId, name: owner.name, email: owner.email } : null,
      members,
    };
  });
}

export interface DeletionPreview {
  /** Eigene Bereiche, die mit dem Konto gelöscht werden, samt den anderen Mitgliedern, die dadurch den Zugriff verlieren. */
  ownedSpaces: { id: string; others: { name: string; email: string; role: Role }[] }[];
  /** In wie vielen fremden Bereichen das Konto Mitglied ist (es verlässt sie). */
  memberships: number;
}

export async function deletionPreview(db: Db, userId: string): Promise<DeletionPreview> {
  const all = await accountOverview(db, userId);
  return {
    ownedSpaces: all
      .filter((s) => s.owner?.userId === userId)
      .map((s) => ({ id: s.id, others: s.members.filter((m) => m.userId !== userId).map((m) => ({ name: m.name, email: m.email, role: m.role })) })),
    memberships: all.filter((s) => s.owner?.userId !== userId).length,
  };
}
