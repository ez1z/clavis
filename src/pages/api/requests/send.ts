import type { APIRoute } from 'astro';
import { json, readWrite, reply, requireWriter } from '../../../lib/api';
import { alertAfterResponse } from '../../../lib/bot/after';
import { notifyAdmins } from '../../../lib/bot/alerts';
import { createRequest, inputError, requestInputSchema } from '../../../lib/requests';
import { getDb } from '../../../lib/server';

export const prerender = false;

/**
 * Send a request. Form fields: kind, visibility, title, body, and by kind
 * field, proposedValue, sourceUrl, pagePath, entityType + entityId.
 * Signed in only; five per user per day, the sixth gets `daily`.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const req = await readWrite(request);
  if (!req) return json({ error: 'invalid' }, 400);
  const gate = await requireWriter(request, req);
  if (!gate.ok) return gate.response;
  const input = requestInputSchema.safeParse(req.input);
  if (!input.success) {
    return reply(req, { ok: false, error: inputError(input.error), status: 400 });
  }
  const result = await createRequest(getDb(), gate.signedIn.user.id, req.lang, input.data);
  if (!result.ok) {
    return reply(req, {
      ok: false,
      error: result.error,
      status: result.error === 'daily' ? 429 : 400,
    });
  }
  alertAfterResponse(locals, 'admin alert', (d) =>
    notifyAdmins(d.db, d.send, d.siteUrl, 'request'),
  );
  const to = `/${req.lang}/requests/${result.id}?sent=1`;
  return reply(req, { ok: true, to, body: { id: result.id, href: to } });
};
