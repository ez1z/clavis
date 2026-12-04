# Issue fixer log

One dated entry per run of the daily issue check.

## 2026-12-04

- Write access from a thread session: works (read issues, push branches).
- Open GitHub issues: all are about the old UniPath setup (Supabase, Vercel) or planning. None apply to this codebase.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (408 unit tests): all pass.
- `pnpm e2e`: not run. The Playwright browser download is blocked on the cloud machine.
- Local crawl of 560 pages on the production build with the demo seed (tk, ru, en): no 404 or 500. Odd search inputs and bad API input return 200 or 400, never 500.
- Live site: home, search and scholarships load in Turkmen. Some scholarship amount texts in the live data show research notes (for example that a page did not open). That is a data fix in admin, not a code fix.
- Merged: nothing. PRs waiting: none.
