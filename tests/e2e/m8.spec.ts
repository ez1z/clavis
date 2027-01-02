/**
 * M8 checks (SPEC): axe finds no serious issues; the strict CSP blocks
 * nothing the site itself uses; security headers on every kind of response;
 * 404 page; sitemap with hreflang; robots.txt. Budgets are in m2.spec.ts.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ownIpPerTest, signInByEmail, uniqueEmail } from './account.ts';
import { msg } from './helpers.ts';

ownIpPerTest();

const PUBLIC_PAGES = [
  '/tk',
  '/en/search',
  '/en/search?tab=universities',
  '/ru/universities/demo-university-1',
  '/en/programs/demo-u6-computer-science',
  '/en/colleges/demo-pathway-college-1',
  '/en/scholarships',
  '/tk/scholarships/demo-scholarship-1',
  '/en/discussions',
  '/en/compare?ids=101',
  '/en/about',
  '/en/how-we-check',
  '/en/sign-in',
  '/en/nothing-here',
];

/** CSP refusals show in the console ("Refused to …" / "Content Security Policy"). */
function watchCsp(page: Page): string[] {
  const refused: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to (load|execute|apply|frame|connect)/i.test(text)) {
      refused.push(`${page.url()}: ${text}`);
    }
  });
  return refused;
}

/**
 * Scrolls every client:visible island into view so it hydrates (and runs
 * under the CSP), then waits for them. Islands in hidden parts of the layout
 * (a closed sheet, desktop-only blocks on a phone) never show, so never load.
 */
async function hydrateAll(page: Page) {
  const waiting = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('astro-island[ssr][client="visible"]')].filter((island) =>
          [...island.children].some((child) => child.getClientRects().length > 0),
        ).length,
    );
  const islands = page.locator('astro-island[client="visible"]');
  for (let i = 0; i < (await islands.count()); i++) {
    await islands.nth(i).evaluate((island) => island.firstElementChild?.scrollIntoView());
  }
  await page.waitForLoadState('networkidle');
  await expect.poll(waiting).toBe(0);
}

async function seriousIssues(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test.describe('Accessibility and CSP', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`public pages: no serious axe issues, nothing refused by the CSP (${theme})`, async ({
      page,
      context,
    }) => {
      test.slow();
      await context.addCookies([
        { name: 'clavis_theme', value: theme, url: 'http://localhost:4321' },
      ]);
      const refused = watchCsp(page);
      const issues: string[] = [];
      for (const path of PUBLIC_PAGES) {
        await page.goto(path);
        await hydrateAll(page);
        issues.push(...(await seriousIssues(page)).map((issue) => `${path}: ${issue}`));
      }
      expect(issues).toEqual([]);
      expect(refused).toEqual([]);
    });
  }

  test('account pages: no serious axe issues, nothing refused', async ({ page }, info) => {
    test.slow();
    const refused = watchCsp(page);
    await signInByEmail(page, uniqueEmail(info, 'a11y'));
    const issues: string[] = [];
    for (const path of ['/en/my', '/en/my/saved', '/en/my/share', '/en/my/profile', '/ru/my']) {
      await page.goto(path);
      await hydrateAll(page);
      issues.push(...(await seriousIssues(page)).map((issue) => `${path}: ${issue}`));
    }
    expect(issues).toEqual([]);
    expect(refused).toEqual([]);
  });
});

test.describe('Security headers', () => {
  const headerChecks = (headers: Record<string, string>) => {
    const csp = headers['content-security-policy'] ?? '';
    expect(csp).toContain('frame-ancestors https://web.telegram.org');
    expect(csp).toContain("object-src 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('camera=()');
  };

  test('on prerendered pages, server pages, cached pages, API and files', async ({ request }) => {
    for (const path of [
      '/en/about', // prerendered (public/_headers)
      '/en/search', // cached server page
      '/en/search', // the same, from the cache
      '/en/sign-in', // private server page
      '/api/search/count?kind=programs', // API
      '/favicon.svg', // static file
      '/en/nothing-here', // 404
    ]) {
      const response = await request.get(path);
      headerChecks(response.headers());
    }
  });

  test("scripts only by hash, never inline or eval'd", async ({ request }) => {
    for (const path of ['/en/search', '/en/universities/demo-university-1']) {
      const csp = (await request.get(path)).headers()['content-security-policy'] ?? '';
      const scriptSrc = /script-src ([^;]*)/.exec(csp)?.[1] ?? '';
      expect(scriptSrc).toMatch(/^'self' 'sha256-/);
      expect(scriptSrc).not.toContain('unsafe-inline');
      expect(scriptSrc).not.toContain('unsafe-eval');
      expect(csp).toContain("default-src 'self'");
      // Inline <style> is allowed (astro.config.mjs explains why); styles from elsewhere are not.
      expect(/style-src ([^;]*)/.exec(csp)?.[1]?.trim()).toBe("'self' 'unsafe-inline'");
    }
  });

  test('the Telegram Login Widget script is allowed on its page only', async ({ request }) => {
    const scriptSrc = async (path: string) =>
      /script-src ([^;]*)/.exec(
        (await request.get(path)).headers()['content-security-policy'] ?? '',
      )?.[1] ?? '';
    const widget = await scriptSrc('/en/sign-in/telegram');
    expect(widget).toContain('https://telegram.org');
    expect(widget).toContain("'self'");
    expect(await scriptSrc('/en/sign-in')).not.toContain('telegram.org');
    expect(await scriptSrc('/en/search')).not.toContain('telegram.org');
    const frameSrc = async (path: string) =>
      (await request.get(path)).headers()['content-security-policy'] ?? '';
    expect(await frameSrc('/en/sign-in/telegram')).toContain(
      'frame-src https://oauth.telegram.org',
    );
    expect(await frameSrc('/en/search')).not.toContain('frame-src');
  });

  test('prerendered pages link to addresses without .html', async ({ page }) => {
    await page.goto('/tk/about');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/tk\/about$/);
    await expect(page.locator('link[hreflang="ru"]')).toHaveAttribute('href', /\/ru\/about$/);
    await expect(page.locator('a[data-set-lang="en"]')).toHaveAttribute('href', '/en/about');
  });

  test('prerendered pages carry the policy as a meta tag', async ({ page }) => {
    await page.goto('/en/about');
    const meta = page.locator('meta[http-equiv="content-security-policy"]');
    await expect(meta).toHaveAttribute('content', /script-src 'self' 'sha256-/);
  });
});

test.describe('Not found', () => {
  test('an unknown address is a 404 in the language of the address', async ({ page }) => {
    const response = await page.goto('/ru/no-such-page');
    expect(response?.status()).toBe(404);
    expect(response?.headers()['cache-control']).toContain('no-store');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(msg('ru', 'notFound.title'));
    await expect(page.getByRole('link', { name: msg('ru', 'notFound.search') })).toHaveAttribute(
      'href',
      '/ru/search',
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  });

  test('outside a language, it uses the saved language', async ({ page, context }) => {
    await context.addCookies([{ name: 'clavis_lang', value: 'en', url: 'http://localhost:4321' }]);
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page).toHaveURL(/\/en\/no-such-page$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(msg('en', 'notFound.title'));
  });
});

test.describe('Sitemap and robots', () => {
  test('sitemap.xml lists published pages in three languages with hreflang', async ({
    request,
  }) => {
    const response = await request.get('/sitemap.xml');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/xml');
    const body = await response.text();
    for (const lang of ['tk', 'ru', 'en']) {
      expect(body).toContain(
        `<loc>http://localhost:4321/${lang}/universities/demo-university-1</loc>`,
      );
    }
    expect(body).toContain('hreflang="x-default" href="http://localhost:4321/tk/search"');
    expect(body).not.toContain('/my');
    expect(body).not.toContain('/admin');
    // Every listed page opens.
    const locs = [...body.matchAll(/<loc>http:\/\/localhost:4321([^<]+)<\/loc>/g)].map(
      (m) => m[1] ?? '',
    );
    for (const path of locs.filter((p) => p.startsWith('/en/')).slice(0, 25)) {
      expect((await request.get(path)).status(), path).toBe(200);
    }
  });

  test('robots.txt points at the sitemap', async ({ request }) => {
    const body = await (await request.get('/robots.txt')).text();
    expect(body).toContain('Sitemap: http://localhost:4321/sitemap.xml');
    expect(body).toContain('Disallow: /admin');
    expect(body).toContain('User-agent: ClaudeBot');
  });
});

test.describe('Readable for search engines and AI assistants', () => {
  test('llms.txt links each university to its Markdown view, which opens', async ({ request }) => {
    const response = await request.get('/llms.txt');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/markdown');
    const body = await response.text();
    expect(body).toMatch(/^# Clavis/);
    const links = [...body.matchAll(/\((http:\/\/localhost:4321[^)]+\.md)\)/g)].map(
      (m) => m[1] ?? '',
    );
    expect(links.length).toBeGreaterThan(0);
    for (const link of links.slice(0, 5)) {
      expect((await request.get(link)).status(), link).toBe(200);
    }
  });

  test('a record page has a description, link preview, structured data and a Markdown view', async ({
    page,
    request,
  }) => {
    await page.goto('/en/programs/demo-u1-medicine');
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    expect(description).toContain('Medicine');
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Medicine/);
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const types = blocks.map((text) => (JSON.parse(text) as { '@type': string })['@type']);
    expect(types).toEqual(expect.arrayContaining(['BreadcrumbList']));

    const href = await page
      .locator('link[rel="alternate"][type="text/markdown"]')
      .getAttribute('href');
    expect(href).toBe('http://localhost:4321/en/programs/demo-u1-medicine.md');
    const markdown = await request.get(href ?? '');
    expect(markdown.status()).toBe(200);
    expect(markdown.headers()['content-type']).toContain('text/markdown');
    expect(markdown.headers()['link']).toBe(
      '<http://localhost:4321/en/programs/demo-u1-medicine>; rel="canonical"',
    );
    expect(await markdown.text()).toMatch(/^# Medicine\n/);

    await page.goto('/en/universities/demo-university-1');
    const uni = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(uni.map((text) => (JSON.parse(text) as { '@type': string })['@type'])).toEqual([
      'CollegeOrUniversity',
      'BreadcrumbList',
    ]);
  });

  test('a Markdown view of an unknown record is a 404', async ({ request }) => {
    expect((await request.get('/en/universities/no-such-university.md')).status()).toBe(404);
  });

  test('forms stay out of search engines without link previews', async ({ page }) => {
    await page.goto('/en/report');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('meta[property="og:title"]')).toHaveCount(0);
  });
});
