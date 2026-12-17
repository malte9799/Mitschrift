import { describe, expect, it } from 'vitest';
import { syncBadge } from './badge';

const st = (over: Partial<Parameters<typeof syncBadge>[0]> = {}) => ({ conn: 'online' as const, pending: 0, seeding: null, ...over });

describe('Status neben dem Cloud-Symbol', () => {
  it('synchronisiert, synchronisiert gerade, offline, gesperrt', () => {
    expect(syncBadge(st(), 'ok').kind).toBe('synced');
    expect(syncBadge(st({ pending: 3 }), 'ok').kind).toBe('syncing');
    expect(syncBadge(st({ seeding: { done: 1, total: 5 } }), 'ok').label).toContain('1 / 5');
    expect(syncBadge(st({ conn: 'connecting' }), 'ok').kind).toBe('syncing');
    expect(syncBadge(st({ conn: 'offline', pending: 2 }), 'ok')).toEqual({ kind: 'offline', label: 'Offline · 2 Änderungen warten' });
    expect(syncBadge(st({ conn: 'off' }), 'locked').kind).toBe('locked');
    expect(syncBadge(st({ conn: 'off' }), 'signed-out').kind).toBe('locked');
  });
  it('abgemeldet/gesperrt: als „Sync pausiert“ mit passender Abhilfe', () => {
    expect(syncBadge(st({ conn: 'off' }), 'signed-out')).toEqual({ kind: 'locked', label: 'Sync pausiert – nicht angemeldet', fix: 'login' });
    expect(syncBadge(st({ conn: 'denied', denied: 401 }), 'ok').fix).toBe('login');
    expect(syncBadge(st({ conn: 'off' }), 'locked').fix).toBe('unlock');
    expect(syncBadge(st(), 'ok').fix).toBeUndefined();
  });
  it('pausiert, abgelehnt, Fehler', () => {
    expect(syncBadge(st({ paused: true }), 'ok').kind).toBe('paused');
    expect(syncBadge(st({ conn: 'denied', denied: 401 }), 'ok').kind).toBe('locked');
    expect(syncBadge(st({ conn: 'denied', denied: 403 }), 'ok').kind).toBe('error');
    expect(syncBadge(st({ conn: 'off' }), 'removed').kind).toBe('error');
  });
});
