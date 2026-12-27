/** Compares the webhook secret Telegram sent with ours, without stopping at the first difference. */
export function sameSecret(given: string | null, expected: string): boolean {
  if (given === null || expected === '') return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
