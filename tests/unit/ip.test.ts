import { describe, expect, it } from 'vitest';
import { limitKeyForIp } from '../../src/lib/ip.ts';

describe('limitKeyForIp', () => {
  it('keeps IPv4 and unwraps IPv4-mapped IPv6', () => {
    expect(limitKeyForIp('203.0.113.9')).toBe('203.0.113.9');
    expect(limitKeyForIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(limitKeyForIp('local')).toBe('local');
  });

  it('reduces IPv6 to its /64, however it is written', () => {
    const key = '2001:db8:1:2::/64';
    expect(limitKeyForIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(key);
    expect(limitKeyForIp('2001:0db8:0001:0002::1')).toBe(key);
    expect(limitKeyForIp('2001:DB8:1:2:ffff::')).toBe(key);
    expect(limitKeyForIp('2001:db8:1:2:0:0:0:1')).toBe(key);
  });

  it('expands :: correctly at the start, middle and end', () => {
    expect(limitKeyForIp('::1')).toBe('0:0:0:0::/64');
    expect(limitKeyForIp('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(limitKeyForIp('2001:db8:1::')).toBe('2001:db8:1:0::/64');
    expect(limitKeyForIp('fe80::1:2:3')).toBe('fe80:0:0:0::/64');
  });

  it('leaves what it cannot read as it is', () => {
    expect(limitKeyForIp('zz::1')).toBe('zz::1');
  });
});
