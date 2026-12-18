import { describe, expect, it } from 'vitest';
import { clientIp, ipKey } from '../src/clientIp';

const req = (h: Record<string, string>) => new Request('https://notes.maltee.dev/api/x', { headers: h });

describe('IP für Mengenbegrenzungen', () => {
  it('nimmt CF-Connecting-IP; X-Forwarded-For zählt in Produktion nicht', () => {
    expect(clientIp(req({ 'CF-Connecting-IP': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }), {})).toBe('1.2.3.4');
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9' }), {})).toBe('lokal');
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9' }), { ALLOW_LOCAL_ORIGINS: '0' })).toBe('lokal');
    expect(clientIp(req({}), {})).toBe('lokal');
  });

  it('lokal (ALLOW_LOCAL_ORIGINS=1) darf X-Forwarded-For nutzen, die erste Adresse', () => {
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 10.0.0.1' }), { ALLOW_LOCAL_ORIGINS: '1' })).toBe('9.9.9.9');
    expect(clientIp(req({ 'CF-Connecting-IP': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }), { ALLOW_LOCAL_ORIGINS: '1' })).toBe('1.2.3.4');
    expect(clientIp(req({}), { ALLOW_LOCAL_ORIGINS: '1' })).toBe('lokal');
  });

  it('IPv6 wird auf das /64-Präfix gekürzt, IPv4 bleibt', () => {
    expect(ipKey('1.2.3.4')).toBe('1.2.3.4');
    const a = ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(a).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:0DB8:0001:0002:0000:0000:0000:0001')).toBe(a);
    expect(ipKey('2001:db8:1:2::1')).toBe(a);
    expect(ipKey('2001:db8:1:3::1')).not.toBe(a);
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipKey('::1')).toBe('0:0:0:0::/64');
    expect(ipKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(clientIp(req({ 'CF-Connecting-IP': '2001:db8:1:2:1:2:3:4' }), {})).toBe(a);
  });

  it('Unlesbares bleibt unverändert (kleingeschrieben), wird nicht zu einem gemeinsamen Schlüssel', () => {
    expect(ipKey('xyz:zz')).toBe('xyz:zz');
  });
});
