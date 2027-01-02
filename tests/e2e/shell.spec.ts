import { expect, test } from '@playwright/test';
import { hasNoHorizontalOverflow, isPhone, LANGS, mainNav, msg } from './helpers';

// The glass look: dark for everyone, light only when chosen (the clavis_theme cookie).
const SURFACE = { light: 'rgb(238, 241, 250)', dark: 'rgb(10, 14, 34)' } as const;
const INK = { light: 'rgb(11, 16, 32)', dark: 'rgb(244, 247, 255)' } as const;

test.describe('Home in every language and theme', () => {
  for (const lang of LANGS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${lang} ${theme}`, async ({ page }, testInfo) => {
        // A light phone still gets the dark glass look unless light is chosen.
        await page.emulateMedia({ colorScheme: 'light' });
        if (theme === 'light') {
          await page
            .context()
            .addCookies([{ name: 'clavis_theme', value: 'light', url: 'http://localhost:4321' }]);
        }
        const response = await page.goto(`/${lang}`);
        expect(response?.status()).toBe(200);

        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          msg(lang, 'home.headline'),
        );
        await expect(page).toHaveTitle(msg(lang, 'home.title'));

        const colours = await page.evaluate(() => {
          const style = getComputedStyle(document.body);
          return { background: style.backgroundColor, text: style.color };
        });
        expect(colours.background).toBe(SURFACE[theme]);
        expect(colours.text).toBe(INK[theme]);

        // The tabs, translated, in the nav for this width (short labels on phones).
        // On desktop My Clav is the button on the right, not a menu item.
        const nav = mainNav(page, testInfo.project.name);
        await expect(nav).toBeVisible();
        const sections = ['universities', 'ministry', 'scholarships', 'discussions'];
        const phone = isPhone(testInfo.project.name);
        const middle = phone
          ? sections.map((s) => `nav.tab.${s}`)
          : sections.map((s) => `nav.${s}`);
        const names = ['nav.home', ...middle, ...(phone ? ['nav.my'] : [])].map((key) =>
          msg(lang, key),
        );
        const links = nav.getByRole('link');
        await expect(links).toHaveCount(names.length);
        for (const [i, name] of names.entries()) {
          await expect(links.nth(i)).toHaveAccessibleName(name);
        }
        await expect(nav.getByRole('link', { name: msg(lang, 'nav.home') })).toHaveAttribute(
          'aria-current',
          'page',
        );

        expect(await hasNoHorizontalOverflow(page)).toBe(true);

        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: testInfo.outputPath(`home-${lang}-${theme}.png`),
          fullPage: true,
        });
        await page.screenshot({
          path: `test-results/screens/${testInfo.project.name}-${lang}-${theme}.png`,
        });
      });
    }
  }
});

test.describe('App shell layout', () => {
  test('shows the right navigation for the width', async ({ page }, testInfo) => {
    await page.goto('/en');
    const headerNav = page.locator('.header-nav');
    const bottomBar = page.locator('.bottom-bar');
    const signIn = page.getByRole('link', { name: 'Sign in' });
    if (isPhone(testInfo.project.name)) {
      await expect(bottomBar).toBeVisible();
      await expect(headerNav).toBeHidden();
      await expect(signIn).toBeHidden();
      // The bar floats just above the bottom edge of the screen.
      const box = await bottomBar.boundingBox();
      const viewport = page.viewportSize();
      const gap = box && viewport ? viewport.height - (box.y + box.height) : -1;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(16);
    } else {
      await expect(headerNav).toBeVisible();
      await expect(signIn).toBeVisible();
      await expect(bottomBar).toBeHidden();
      // One way to My Clav on desktop: the button, not a second menu item.
      await expect(page.locator('header').getByRole('link', { name: 'My Clav' })).toHaveCount(0);
    }
    await expect(page.getByRole('link', { name: 'Clavis home' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Language' })).toBeVisible();
  });

  test('labels and controls are never clipped or squeezed, at the narrowest width too', async ({
    page,
  }, testInfo) => {
    const width = isPhone(testInfo.project.name) ? 360 : 1024;
    await page.setViewportSize({ width, height: 800 });
    for (const lang of LANGS) {
      await page.goto(`/${lang}`);
      await page.evaluate(() => document.fonts.ready);
      expect(await hasNoHorizontalOverflow(page), `${lang} at ${width}px`).toBe(true);

      const problems = await page.evaluate(() => {
        const found: string[] = [];
        // At the default text size the bottom bar fits without scrolling.
        const bar = document.querySelector<HTMLElement>('.bottom-bar ul');
        if (bar && bar.offsetParent !== null && bar.scrollWidth > bar.clientWidth) {
          found.push(`bottom bar needs ${bar.scrollWidth}px but has ${bar.clientWidth}px`);
        }
        const controls = document.querySelectorAll<HTMLElement>('header a, .bottom-bar a');
        for (const el of controls) {
          const style = getComputedStyle(el);
          if (style.display === 'none' || el.offsetParent === null) continue;
          const rect = el.getBoundingClientRect();
          const name = el.textContent?.trim() ?? el.getAttribute('aria-label') ?? '';
          if (rect.width < 44 || rect.height < 44) {
            found.push(`${name}: ${rect.width}x${rect.height} is under 44px`);
          }
          if (el.scrollWidth > el.clientWidth + 1) found.push(`${name}: text overflows`);

          // No word may be split across two lines ("Universitie / s"); breaking
          // after a hyphen ("Sorag- / Jogap") is fine.
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.parentElement?.closest('.visually-hidden')) continue;
            const text = node.textContent ?? '';
            for (const match of text.matchAll(/[^\s-]+/g)) {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
              if (lines.size > 1) found.push(`${name}: "${match[0]}" is split across lines`);
            }
          }
        }
        return found;
      });
      expect(problems, `${lang} at ${width}px`).toEqual([]);
    }
  });

  test('desktop menu stays on one line, with room for a window scrollbar', async ({
    page,
  }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The header menu is for desktops only.');
    // Test browsers hide the scrollbar; on Windows it takes about 17px of the
    // window, so the menu needs that much room to spare at the narrowest width.
    for (const width of [1024, 1199, 1200, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const lang of LANGS) {
        await page.goto(`/${lang}`);
        await page.evaluate(() => document.fonts.ready);
        const result = await page.evaluate(() => {
          const links = [...document.querySelectorAll<HTMLElement>('.header-nav a')];
          const actions = document.querySelector<HTMLElement>('.header-actions');
          const rows = new Set(links.map((a) => Math.round(a.getBoundingClientRect().top)));
          const menuEnd = Math.max(...links.map((a) => a.getBoundingClientRect().right));
          return {
            rows: rows.size,
            spare: (actions?.getBoundingClientRect().left ?? 0) - menuEnd,
          };
        });
        const where = `${lang} at ${width}px`;
        expect(result.rows, `${where}: menu rows`).toBe(1);
        expect(result.spare, `${where}: room before the language switch`).toBeGreaterThanOrEqual(
          24,
        );
      }
    }
  });

  test('bottom bar: six equal icon tabs, each named for screen readers', async ({
    page,
  }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'The bottom bar is for phones only.');
    // 320: iPhone SE (1st) and small Androids; 344: Galaxy Fold cover; 360–430: most phones.
    for (const width of [320, 344, 360, 375, 390, 412, 430]) {
      await page.setViewportSize({ width, height: 800 });
      for (const lang of LANGS) {
        await page.goto(`/${lang}`);
        const result = await page.evaluate(() => {
          const bar = document.querySelector<HTMLElement>('.bottom-bar ul');
          const links = [...document.querySelectorAll<HTMLElement>('.bottom-bar a')];
          const tabs = [...document.querySelectorAll<HTMLElement>('.bottom-bar li')].map(
            (li) => li.getBoundingClientRect().width,
          );
          return {
            scrolls: bar ? bar.scrollWidth > bar.clientWidth : true,
            tabSpread: Math.max(...tabs) - Math.min(...tabs),
            smallest: Math.min(...links.map((a) => Math.min(a.offsetWidth, a.offsetHeight))),
            // Only icons show: no tab has visible text, and each is named for screen readers.
            visibleLabels: links.filter((a) => (a.textContent ?? '').trim() !== '').length,
            names: links.map((a) => a.getAttribute('aria-label')?.trim() ?? ''),
          };
        });
        const where = `${lang} at ${width}px`;
        expect(result.scrolls, `${where}: bar scrolls`).toBe(false);
        // Every tab is the same width, in every language and on every phone.
        expect(result.tabSpread, `${where}: tabs differ in width`).toBeLessThan(1);
        expect(result.smallest, `${where}: tab under 44 px`).toBeGreaterThanOrEqual(44);
        expect(result.visibleLabels, `${where}: visible labels`).toBe(0);
        expect(
          result.names.every((name) => name.length > 0),
          `${where}: names`,
        ).toBe(true);
      }
    }
  });
});

test.describe('Language routing', () => {
  test('/ opens Turkmen on a first visit', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/tk$/);
  });

  test('/ opens the saved language', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'clavis_lang', value: 'ru', url: baseURL as string }]);
    await page.goto('/');
    await expect(page).toHaveURL(/\/ru$/);
  });

  test('an invalid saved language falls back to Turkmen', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'clavis_lang', value: 'xx', url: baseURL as string }]);
    await page.goto('/');
    await expect(page).toHaveURL(/\/tk$/);
  });

  test('a link without a language opens in the saved language', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: 'clavis_lang', value: 'ru', url: baseURL as string }]);
    const response = await page.goto('/scholarships?page=1');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/ru\/scholarships\?page=1$/);
  });

  test('a link without a language opens Turkmen on a first visit', async ({ request }) => {
    const response = await request.get('/search', { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers()['location']).toBe('/tk/search');
    expect(response.headers()['cache-control']).toContain('no-store');
  });

  test('assets and the API are not sent to a language', async ({ request }) => {
    expect((await request.get('/api/no-such-thing', { maxRedirects: 0 })).status()).toBe(404);
    expect((await request.get('/_astro/no-such-file.js', { maxRedirects: 0 })).status()).toBe(404);
    expect((await request.get('/llms.txt', { maxRedirects: 0 })).status()).toBe(200);
    expect((await request.get('/sitemap.xml', { maxRedirects: 0 })).status()).toBe(200);
  });

  test('the language switch opens the same page and remembers the choice', async ({ page }) => {
    await page.goto('/tk');
    await page
      .getByRole('navigation', { name: msg('tk', 'lang.label') })
      .getByRole('link', { name: 'EN – English' })
      .click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.goto('/');
    await expect(page).toHaveURL(/\/en$/);
  });

  test('every page lists hreflang alternates for the three languages', async ({ page }) => {
    await page.goto('/ru');
    const alternates = await page
      .locator('link[rel="alternate"][hreflang]')
      .evaluateAll((links) =>
        links.map((link) => [
          link.getAttribute('hreflang'),
          new URL(link.getAttribute('href') ?? '').pathname,
        ]),
      );
    expect(alternates).toEqual([
      ['tk', '/tk'],
      ['ru', '/ru'],
      ['en', '/en'],
      ['x-default', '/tk'],
    ]);
  });

  test('an unknown language prefix is a 404', async ({ page }) => {
    const response = await page.goto('/de');
    expect(response?.status()).toBe(404);
  });
});

test.describe('Without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('Home renders fully as plain HTML', async ({ page }, testInfo) => {
    await page.goto('/ru');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(msg('ru', 'home.headline'));
    await expect(mainNav(page, testInfo.project.name).getByRole('link')).toHaveCount(
      isPhone(testInfo.project.name) ? 6 : 5,
    );
    // The language switch is plain links.
    await page
      .getByRole('navigation', { name: msg('ru', 'lang.label') })
      .getByRole('link', { name: 'TK – Türkmençe' })
      .click();
    await expect(page).toHaveURL(/\/tk$/);
  });
});

test.describe('Keyboard', () => {
  test('the first Tab shows a skip link that moves focus to the content', async ({ page }) => {
    await page.goto('/en');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });

  test('focused links show a visible ring in the brand colour', async ({ page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Keyboard focus is checked on desktop.');
    await page.goto('/en');
    await page.keyboard.press('Tab'); // skip link
    await page.keyboard.press('Tab'); // logo
    const outline = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement as Element);
      return { style: style.outlineStyle, width: style.outlineWidth, colour: style.outlineColor };
    });
    expect(outline).toEqual({ style: 'solid', width: '3px', colour: 'rgb(143, 216, 255)' });
  });
});
