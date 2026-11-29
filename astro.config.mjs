// @ts-check
import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import { defineConfig } from 'astro/config';
import { META_DIRECTIVES, themeScriptHash } from './src/lib/security.ts';

// Workers Builds (Cloudflare's builds from GitHub) sets WORKERS_CI=1. A build there is
// always for the live Worker, so it takes wrangler.jsonc `env.production` whatever the
// dashboard's build command is. Without this, `astro build` there used the local config
// (placeholder D1 and KV ids, an R2 bucket that doesn't exist) and every deploy failed.
// Locally and in GitHub Actions nothing changes.
if (process.env.WORKERS_CI && !process.env.CLOUDFLARE_ENV) {
  process.env.CLOUDFLARE_ENV = 'production';
}

// A new id per build, so cached HTML from an older deploy (with older CSS and asset
// names) is never served after a deploy. See cacheKey in src/lib/cache.ts.
const BUILD_ID = Date.now().toString(36);

export default defineConfig({
  // Pages are static by default; data pages opt out with `export const prerender = false`.
  output: 'static',
  // Prerendered pages are written as about.html, so /en/about is served without a
  // redirect to /en/about/ and matches the links and canonical URLs.
  // CSS is inlined: on a 400 ms-round-trip phone network, a separate stylesheet costs
  // a whole extra round trip before anything shows (SPEC: first content in < 2 s).
  build: { format: 'file', inlineStylesheets: 'always' },
  trailingSlash: 'never',
  adapter: cloudflare({
    // Images are resized on upload (M7) and served from R2, so no runtime image service.
    imageService: 'passthrough',
    // Never reach real Cloudflare resources from local dev.
    remoteBindings: false,
  }),
  // Islands are written as React components; Preact's compat layer runs them in about
  // 5 KB instead of React's ~69 KB, which keeps pages under the 60 KB JavaScript budget.
  integrations: [preact({ compat: true })],
  // Better Auth owns sessions (M3); Astro's own KV-backed sessions stay off.
  session: false,
  security: {
    // CSRF: cross-site form posts to server pages are refused (Astro's default, kept explicit).
    checkOrigin: true,
    // CSP on every page: scripts only by hash (Astro's own and the theme script);
    // the header half (frame-ancestors and friends) is in src/lib/security.ts.
    csp: {
      directives: [...META_DIRECTIVES],
      scriptDirective: { hashes: [await themeScriptHash()] },
      // Inline <style> is allowed rather than hashed: Astro would list the hash of
      // every stylesheet in the build (~70) on every page, about 4 KB, which cost
      // 0.4 s of first paint on Slow 3G (SPEC budget: under 2 s). Scripts stay strict.
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
  devToolbar: { enabled: false },
  // No Markdown code blocks; Shiki's inline styles wouldn't pass the CSP anyway.
  markdown: { syntaxHighlight: false },
  vite: {
    define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
    // Page scripts load as small cached files instead of being inlined into every
    // page. Module scripts never hold up first paint, but inlined they added their
    // bytes (and a CSP hash each) to every HTML response, which pushed pages past
    // the first 14 KB a phone gets in one round trip (SPEC: first content < 2 s).
    build: { assetsInlineLimit: 0 },
  },
});
