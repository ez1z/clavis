/** Pure IP helpers for rate limits (no Worker imports, so unit tests can load them). */

/**
 * The address to limit by: an IPv4 as is, an IPv4-mapped IPv6 as its IPv4, any
 * other IPv6 as its /64 (one customer holds a whole /64, so rotating inside it
 * must not give fresh limits).
 */
export function limitKeyForIp(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1] as string;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::', 2);
  const hasGap = ip.includes('::');
  const front = head === '' ? [] : head.split(':');
  const back = hasGap && tail !== '' ? tail.split(':') : [];
  const groups = hasGap
    ? [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back]
    : front;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return ip;
  return `${groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
