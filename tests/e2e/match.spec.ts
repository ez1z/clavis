/**
 * Find my match, step pages with JavaScript off (design 5.8): every step is a
 * plain form that posts and redirects; answers ride in a session cookie.
 */
import { expect, test, type Page } from '@playwright/test';
import { signInByEmail, uniqueEmail } from './account.ts';
import { fill, msg } from './helpers.ts';

test.use({ javaScriptEnabled: false });

const next = (page: Page) =>
  page.getByRole('button', { name: msg('en', 'match.next'), exact: true }).click();
const pick = (page: Page, key: string, params?: Record<string, string | number>) =>
  page
    .getByLabel(params ? fill('en', key, params) : msg('en', key), { exact: false })
    .first()
    .check();

async function start(page: Page, role: 'student' | 'parent' = 'student') {
  await page.goto('/en/match');
  await page.getByRole('button', { name: msg('en', `match.start.${role}`) }).click();
  await expect(page).toHaveURL(/\/en\/match\/start$/);
}

test('walks the known-major path to results with JavaScript off', async ({ page }) => {
  await start(page);
  await expect(
    page.getByRole('heading', { level: 1, name: msg('en', 'match.q.start.student') }),
  ).toBeVisible();
  await expect(page.getByText('1 / 11')).toBeVisible();
  await pick(page, 'match.opt.start.next_year');
  await next(page);
  await expect(page).toHaveURL(/\/match\/know$/);
  await pick(page, 'match.opt.know.yes');
  await next(page);
  await expect(page).toHaveURL(/\/match\/majors$/);
  await pick(page, 'field.computing');
  await next(page);
  await expect(page).toHaveURL(/\/match\/countries$/);
  await pick(page, 'match.opt.countries.any');
  await next(page);
  await pick(page, 'match.opt.place.any');
  await next(page);
  await pick(page, 'match.opt.language.en');
  await next(page);
  await expect(page).toHaveURL(/\/match\/scores$/);
  await page.getByRole('button', { name: msg('en', 'match.skip') }).click();
  await expect(page).toHaveURL(/\/match\/preyear$/);
  await pick(page, 'match.opt.preyear.yes');
  await next(page);
  await expect(page).toHaveURL(/\/match\/budget$/);
  await pick(page, 'match.opt.budget.upTo', { amount: '$10,000' });
  await next(page);
  await pick(page, 'match.opt.scholarship.no');
  await next(page);
  await expect(page).toHaveURL(/\/match\/priorities$/);
  await expect(page.getByText('11 / 11')).toBeVisible();
  await pick(page, 'match.opt.priority.cost');
  await page.getByRole('button', { name: msg('en', 'match.finish') }).click();
  await expect(page).toHaveURL(/\/en\/match\/results$/);
  await expect(
    page.getByRole('heading', { level: 1, name: msg('en', 'match.results.title.student') }),
  ).toBeVisible();

  // Coming back: the start screen offers the saved answers.
  await page.goto('/en/match');
  await expect(
    page.getByRole('button', { name: msg('en', 'match.start.seeMatches') }),
  ).toBeVisible();
  await page.getByRole('button', { name: msg('en', 'match.start.change') }).click();
  await expect(page).toHaveURL(/\/match\/start$/);
  await expect(page.getByLabel(msg('en', 'match.opt.start.next_year'))).toBeChecked();
});

test('back keeps answers', async ({ page }) => {
  await start(page);
  await pick(page, 'match.opt.start.this_year');
  await next(page);
  await expect(page).toHaveURL(/\/match\/know$/);
  await page.getByRole('link', { name: msg('en', 'match.back') }).click();
  await expect(page).toHaveURL(/\/match\/start$/);
  await expect(page.getByLabel(msg('en', 'match.opt.start.this_year'))).toBeChecked();
  // Back from the first question goes to the start screen.
  await page.getByRole('link', { name: msg('en', 'match.back') }).click();
  await expect(page).toHaveURL(/\/en\/match$/);
});

test("a refresh after Next doesn't resend", async ({ page }) => {
  await start(page);
  await pick(page, 'match.opt.start.unsure');
  await next(page);
  await expect(page).toHaveURL(/\/match\/know$/);
  const response = await page.reload();
  expect(response?.request().method()).toBe('GET');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/match\/know$/);
});

test('results without answers redirects to start', async ({ page }) => {
  await page.goto('/en/match/results');
  await expect(page).toHaveURL(/\/en\/match$/);
  await page.goto('/en/match/place');
  await expect(page).toHaveURL(/\/en\/match$/);
  expect((await page.request.get('/en/match/nonsense', { maxRedirects: 0 })).status()).toBe(404);
});

test('a step off the path goes to the first unanswered one', async ({ page }) => {
  await start(page);
  await page.goto('/en/match/subjects');
  await expect(page).toHaveURL(/\/match\/start$/);
});

test('invalid score shows an error summary linking to the field', async ({ page }) => {
  await start(page);
  await page.goto('/en/match/scores');
  await page.getByRole('checkbox', { name: msg('en', 'match.scores.ielts') }).check();
  await page
    .getByLabel(fill('en', 'match.scores.scoreOf', { test: msg('en', 'match.scores.ielts') }))
    .fill('12');
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST'),
    next(page),
  ]);
  expect(response.status()).toBe(422);
  const summary = page.getByRole('alert');
  await expect(summary).toContainText(msg('en', 'match.errorTitle'));
  const link = summary.getByRole('link', { name: msg('en', 'match.error.score') });
  await expect(link).toHaveAttribute('href', '#m-ielts');
  await expect(page.locator('#m-ielts')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#m-ielts')).toHaveValue('12');
  // A decimal comma is fine.
  await page.locator('#m-ielts').fill('6,5');
  await next(page);
  await expect(page).toHaveURL(/\/match\/preyear$/);
});

test('parent wording', async ({ page }) => {
  await start(page, 'parent');
  await expect(
    page.getByRole('heading', { level: 1, name: msg('en', 'match.q.start.parent') }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('your child');
});

test('match pages are private and out of search engines', async ({ page }) => {
  const startScreen = await page.request.get('/en/match');
  expect(startScreen.headers()['cache-control']).toBe('private, no-store');
  await start(page);
  const step = await page.request.get('/en/match/start');
  expect(step.headers()['cache-control']).toBe('private, no-store');
  expect(await step.text()).toContain('<meta name="robots" content="noindex">');
});

test('signing out forgets the answers on this browser', async ({ page }, info) => {
  await signInByEmail(page, uniqueEmail(info, 'match-signout'));
  await start(page);
  await pick(page, 'match.opt.start.next_year');
  await next(page);
  await page.goto('/en/match');
  await expect(page.getByRole('button', { name: msg('en', 'match.start.continue') })).toBeVisible();
  await page.goto('/en/my/profile');
  await page.getByRole('button', { name: msg('en', 'profile.signOut') }).click();
  await page.goto('/en/match');
  await expect(page.getByRole('button', { name: msg('en', 'match.start.student') })).toBeVisible();
  await expect(page.getByRole('button', { name: msg('en', 'match.start.continue') })).toHaveCount(
    0,
  );
});
