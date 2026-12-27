import type { APIRoute } from 'astro';
import * as z from 'zod';
import { json, readWrite, reply, requireWriter } from '../../../lib/api';
import {
  createEssay,
  deleteEssay,
  essayFieldsSchema,
  essayIdSchema,
  essaysPath,
  MAX_ESSAY_REQUEST,
  newEssaySchema,
  saveEssay,
} from '../../../lib/essays';
import { getDb } from '../../../lib/server';

export const prerender = false;

const bodySchema = z.discriminatedUnion('action', [
  newEssaySchema.extend({ action: z.literal('create') }),
  essayFieldsSchema.extend({
    action: z.literal('save'),
    id: essayIdSchema,
  }),
  z.object({
    action: z.literal('delete'),
    id: essayIdSchema,
    // The form's "Yes, delete" box; an island sends true.
    confirm: z.union([z.literal(true), z.literal('1')]),
  }),
]);

/**
 * Start an essay, save it, or delete it. Plain forms from My Clav › Essays (redirect back)
 * or JSON (answers JSON). Every write is the signed-in student's own essay.
 */
export const POST: APIRoute = async ({ request }) => {
  const req = await readWrite(request, MAX_ESSAY_REQUEST);
  if (!req) return json({ error: 'invalid' }, 400);
  const gate = await requireWriter(request, req);
  if (!gate.ok) return gate.response;
  const body = bodySchema.safeParse(req.input);
  if (!body.success) return reply(req, { ok: false, error: 'invalid', status: 400 });

  const db = getDb();
  const userId = gate.signedIn.user.id;
  const b = body.data;
  if (b.action === 'create') {
    const result = await createEssay(db, userId, b);
    if (!result.ok) {
      return reply(req, {
        ok: false,
        error: result.error,
        status: result.error === 'limit' ? 409 : 404,
      });
    }
    return reply(req, {
      ok: true,
      body: { id: result.id },
      to: essaysPath(req.lang, result.id),
    });
  }
  if (b.action === 'save') {
    const page = essaysPath(req.lang, b.id);
    if (!(await saveEssay(db, userId, b.id, b))) {
      return reply(req, { ok: false, error: 'notFound', status: 404 });
    }
    return reply(req, { ok: true, to: `${page}?saved=1#editor` });
  }
  const deleted = await deleteEssay(db, userId, b.id);
  return deleted
    ? reply(req, { ok: true, to: `${essaysPath(req.lang)}?deleted=1` })
    : reply(req, { ok: false, error: 'notFound', status: 404 });
};
