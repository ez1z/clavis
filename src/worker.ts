/**
 * The Worker: redirects retired hostnames to SITE_URL (except /api), lets Astro
 * answer every other request, and runs the daily cron (wrangler.jsonc
 * `triggers.crons`) for deadline reminders, exchange rates, and nightly backups.
 */
import { handle } from '@astrojs/cloudflare/handler';
import { oldAddressRedirect } from './lib/old-address.ts';
import { runScheduled } from './lib/scheduled.ts';

export default {
  fetch(request, env, ctx) {
    return oldAddressRedirect(request, env) ?? handle(request, env, ctx);
  },
  scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduled(controller.cron, env));
  },
} satisfies ExportedHandler<Env>;
