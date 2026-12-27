import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { siteUrl } from '../lib/auth/server';
import { llmsTxt, loadLlmsData } from '../lib/llms';

// From D1, so a newly published record is listed at once; cached like the
// sitemap (lib/cache.ts LLMS_PATH) until the next admin edit.
export const prerender = false;

export const GET: APIRoute = async () => {
  const data = await loadLlmsData(env.DB);
  return new Response(llmsTxt(siteUrl(), data), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
};
