import { api } from './client';

/** Antworten von `GET /api/account/overview` und `…/deletion-preview` (Konto-Verwaltung). */
export type SpaceRole = 'owner' | 'editor' | 'viewer';

export interface OverviewMember {
  userId: string;
  name: string;
  email: string;
  role: SpaceRole;
  status: 'active' | 'pending_key';
}

export interface OverviewSpace {
  id: string;
  role: SpaceRole;
  status: 'active' | 'pending_key';
  createdAt: number;
  keyVersion: number;
  needsRotation: boolean;
  owner: { userId: string; name: string; email: string } | null;
  members: OverviewMember[];
  /** Nur für eigene Bereiche (der Besitzer zahlt den Speicher); `null`, wenn nicht abrufbar. */
  usage: { bytes: number; rows: number } | null;
}

export interface Overview {
  spaces: OverviewSpace[];
  totalBytes: number;
}

export interface DeletionPreview {
  ownedSpaces: { id: string; others: { name: string; email: string; role: SpaceRole }[] }[];
  memberships: number;
}

export const fetchOverview = () => api<Overview>('GET', '/api/account/overview');
export const fetchDeletionPreview = () => api<DeletionPreview>('GET', '/api/account/deletion-preview');

const space = (id: string) => `/api/spaces/${encodeURIComponent(id)}`;
export const changeRole = (spaceId: string, userId: string, role: 'editor' | 'viewer') => api('PUT', `${space(spaceId)}/members/${encodeURIComponent(userId)}/role`, { role });
export const leaveSpaceOnServer = (spaceId: string) => api('POST', `${space(spaceId)}/leave`);
export const deleteSpaceOnServer = (spaceId: string) => api('DELETE', space(spaceId));

export const ROLE_LABEL: Record<SpaceRole, string> = { owner: 'Besitzer', editor: 'Bearbeiten', viewer: 'Nur lesen' };

/** „Bereich A1B2C3“: Bereiche haben keinen Namen (der Server kennt keine Titel), die Kurzform der ID genügt zum Erkennen. */
export const spaceLabel = (id: string) => `Bereich ${id.slice(0, 6)}`;

/** „12 KB“, „3,4 MB“ … (Dezimalkomma). */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 1000 && i < units.length - 1);
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace('.', ',').replace(/,0$/, '')} ${units[i]}`;
}
