import { describe, expect, it } from 'vitest';
import { readLimited } from '../../src/lib/body.ts';

const streamed = (parts: string[]) =>
  new Request('http://x/', {
    method: 'POST',
    body: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    }),
    // @ts-expect-error: Node needs this for a streamed body.
    duplex: 'half',
  });

describe('readLimited', () => {
  it('reads a body within the limit', async () => {
    expect(await readLimited(new Request('http://x/', { method: 'POST', body: 'a=1' }), 10)).toBe(
      'a=1',
    );
  });

  it('refuses when Content-Length is over the limit, before reading', async () => {
    const request = new Request('http://x/', {
      method: 'POST',
      body: 'x'.repeat(20),
      headers: { 'Content-Length': '20' },
    });
    expect(await readLimited(request, 10)).toBeNull();
    expect(request.bodyUsed).toBe(false);
  });

  it('stops a streamed body without a length once it passes the limit', async () => {
    expect(await readLimited(streamed(['12345', '67890', 'more']), 10)).toBeNull();
    expect(await readLimited(streamed(['12345', '67890']), 10)).toBe('1234567890');
  });

  it('counts bytes, not characters', async () => {
    // Seven two-byte letters: 7 characters, 14 bytes.
    expect(await readLimited(streamed(['\u00fd'.repeat(5), '\u00fd'.repeat(2)]), 10)).toBeNull();
    expect(await readLimited(streamed(['\u00fd'.repeat(5)]), 10)).toBe('\u00fd'.repeat(5));
  });

  it('reads an empty body as empty text', async () => {
    expect(await readLimited(new Request('http://x/', { method: 'POST' }), 10)).toBe('');
  });
});
