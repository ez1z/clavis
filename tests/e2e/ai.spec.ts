/**
 * AI reviews with the local fake Gemini (GEMINI_FAKE=1 on localhost): the four
 * kinds, with JavaScript on and off. Each test gets its own IP, so the per-IP
 * AI_LIMITER and daily caps don't spill over between tests.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ownIpPerTest, signInByEmail, uniqueEmail } from './account.ts';
import { msg } from './helpers.ts';

ownIpPerTest();

const PROGRAM = '/en/programs/demo-u6-computer-science';
const UNIVERSITY = '/en/universities/demo-university-1';
const FAKE_SUMMARY = 'This is a local test answer.';

const card = (page: Page) => page.locator('.ai-card');

/** Clicking before the island hydrates would post the plain form: wait for it. */
async function hydrated(page: Page) {
  await page.locator('.ai-trigger').first().scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="AiReview"]:not([ssr])')).toHaveCount(1);
}

async function expectCard(page: Page) {
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText(FAKE_SUMMARY);
  await expect(card(page).getByText(msg('en', 'ai.footer'))).toBeVisible();
}

/** Completes Find my match by posting each step (the cookie is shared with the page). */
async function answerAll(page: Page) {
  const steps: [string, Record<string, string | string[]>][] = [
    ['', { role: 'student' }],
    ['start', { start: 'next_year' }],
    ['know', { knowsMajor: 'yes' }],
    ['majors', { fields: ['computing'] }],
    ['countries', { countries: 'any' }],
    ['place', { place: 'any' }],
    ['language', { languages: 'any' }],
    ['scores', { intent: 'skip' }],
    ['preyear', { preYear: 'yes' }],
    ['budget', { budget: 'unsure' }],
    ['scholarship', { scholarship: 'no' }],
    ['priorities', { priorities: 'cost' }],
  ];
  for (const [step, fields] of steps) {
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      for (const v of Array.isArray(value) ? value : [value]) body.append(name, v);
    }
    const response = await page.request.post(`/en/match${step ? `/${step}` : ''}`, {
      data: body.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'http://localhost:4321',
      },
      maxRedirects: 0,
    });
    expect(response.status(), `${step}: ${await response.text()}`).toBe(303);
  }
}

test.describe('JavaScript on', () => {
  test('program page: summary button shows the card in place', async ({ page }) => {
    await page.goto(PROGRAM);
    await hydrated(page);
    const button = page.getByRole('button', { name: new RegExp(msg('en', 'ai.summary.button')) });
    await expect(button).toBeVisible();
    await button.click();
    await expectCard(page);
    await expect(page).toHaveURL(new RegExp(`${PROGRAM}$`));
  });

  test('university page: summary button shows the card in place', async ({ page }) => {
    await page.goto(UNIVERSITY);
    await hydrated(page);
    await page.getByRole('button', { name: new RegExp(msg('en', 'ai.summary.button')) }).click();
    await expectCard(page);
  });

  test('complete device answers turn it into "Does this fit me?"', async ({ page }) => {
    await answerAll(page);
    await page.goto('/en/match/results');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('clavis.quiz')))
      .toContain('"computing"');
    await page.goto(PROGRAM);
    await hydrated(page);
    const button = page.getByRole('button', { name: new RegExp(msg('en', 'ai.fit.button')) });
    await expect(button).toBeVisible();
    await button.click();
    await expectCard(page);
    await expect(
      card(page).getByRole('heading', { name: msg('en', 'ai.fit.title') }),
    ).toBeVisible();
  });

  test('match results: Write my review shows the card', async ({ page }) => {
    await answerAll(page);
    await page.goto('/en/match/results');
    await hydrated(page);
    await page.getByRole('button', { name: msg('en', 'ai.review.button') }).click();
    await expectCard(page);
    await expect(
      card(page).getByRole('heading', { name: msg('en', 'ai.review.title') }),
    ).toBeVisible();
  });

  test('tracker item: What should I do next? shows the card', async ({ page }, info) => {
    await signInByEmail(page, uniqueEmail(info, 'ai-next'));
    await page.goto('/en/programs/demo-u2-foundation-year');
    await page.getByRole('button', { name: new RegExp(`^${msg('en', 'track.path')}`) }).click();
    await expect(page).toHaveURL(/\/en\/my\/tracker\/\d+$/);
    await hydrated(page);
    await page.getByRole('button', { name: msg('en', 'ai.next.button') }).click();
    await expectCard(page);
    await expect(
      card(page).getByRole('heading', { name: msg('en', 'ai.next.title') }),
    ).toBeVisible();
  });

  test('the answer card has no serious accessibility issues', async ({ page }) => {
    await page.goto(PROGRAM);
    await hydrated(page);
    await page.getByRole('button', { name: new RegExp(msg('en', 'ai.summary.button')) }).click();
    await expectCard(page);
    const result = await new AxeBuilder({ page }).include('.ai-card').analyze();
    expect(
      result.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
  });
});

test.describe('JavaScript off', () => {
  test.use({ javaScriptEnabled: false });

  test('program page: the form lands on the answer page, Back returns', async ({ page }) => {
    await page.goto(PROGRAM);
    await page.getByRole('button', { name: new RegExp(msg('en', 'ai.summary.button')) }).click();
    await expect(page).toHaveURL(/\/en\/ai$/);
    await expectCard(page);
    await page.getByRole('link', { name: msg('en', 'ai.page.back') }).click();
    await expect(page).toHaveURL(new RegExp(`${PROGRAM}$`));
  });

  test('the answer page is never cached', async ({ page }) => {
    await page.goto(PROGRAM);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST'),
      page.getByRole('button', { name: new RegExp(msg('en', 'ai.summary.button')) }).click(),
    ]);
    expect(response.headers()['cache-control']).toBe('private, no-store');
  });

  test('match results: Write my review lands on the answer page', async ({ page }) => {
    await answerAll(page);
    await page.goto('/en/match/results');
    await page.getByRole('button', { name: msg('en', 'ai.review.button') }).click();
    await expect(page).toHaveURL(/\/en\/ai$/);
    await expectCard(page);
  });
});
