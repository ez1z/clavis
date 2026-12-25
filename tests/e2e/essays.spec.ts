/**
 * My Clav › Essays: start an essay for a tracked application, write and save
 * it, get AI feedback (the local Gemini fake), see it go out of date after an
 * edit, and delete the essay. Plain forms: the same steps work without
 * JavaScript, which the second test checks.
 */
import { expect, test, type Page } from '@playwright/test';
import { ownIpPerTest, signInByEmail, uniqueEmail } from './account.ts';
import { hasNoHorizontalOverflow, msg } from './helpers.ts';

ownIpPerTest();

const PROGRAM = '/en/programs/demo-u2-foundation-year';
const ESSAY = `${Array.from({ length: 30 }, () => 'word').join(' ')} and teh end.`;

async function startEssay(page: Page, title: string) {
  await page.goto('/en/my/essays');
  await expect(page.getByRole('heading', { name: msg('en', 'essays.empty.title') })).toBeVisible();
  await expect(page.getByText(msg('en', 'essays.intro'))).toBeVisible();
  await page.getByLabel(msg('en', 'essays.field.title')).fill(title);
  await page.getByRole('button', { name: msg('en', 'essays.create') }).click();
  await expect(page).toHaveURL(/\/en\/my\/essays\/\d+$/);
}

const body = (page: Page) =>
  page.getByRole('textbox', { name: msg('en', 'essays.field.body'), exact: true });

test('write an essay for a tracked application and get AI feedback', async ({ page }, info) => {
  await signInByEmail(page, uniqueEmail(info, 'essays'));
  // My Clav links to the essays even before anything is tracked.
  await expect(
    page.getByRole('link', { name: new RegExp(msg('en', 'essays.link')) }),
  ).toBeVisible();
  // Track a path, then start an essay from the tracked item.
  await page.goto(PROGRAM);
  await page.getByRole('button', { name: new RegExp(`^${msg('en', 'track.path')}`) }).click();
  await expect(page).toHaveURL(/\/en\/my\/tracker\/\d+$/);
  const itemUrl = page.url();
  await expect(page.getByText(msg('en', 'tracker.essays.none'))).toBeVisible();
  await page.getByRole('link', { name: msg('en', 'tracker.essays.add') }).click();
  await expect(page.getByLabel(msg('en', 'essays.field.item'))).not.toHaveValue('');
  await page.getByLabel(msg('en', 'essays.field.title')).fill('Why this path');
  await page.getByLabel(msg('en', 'essays.field.wordLimit')).fill('20');
  await page.getByRole('button', { name: msg('en', 'essays.create') }).click();
  await expect(page).toHaveURL(/\/en\/my\/essays\/\d+$/);

  // The live count follows the text and says when it is over the limit.
  await body(page).fill(ESSAY);
  await expect(page.getByText('Words: 33 of 20')).toBeVisible();
  await expect(page.getByText(msg('en', 'essays.countOver'))).toBeVisible();
  await expect(page.getByText(msg('en', 'essays.unsaved'))).toBeVisible();
  expect(await hasNoHorizontalOverflow(page)).toBe(true);

  await page.getByRole('button', { name: msg('en', 'essays.review.button') }).click();
  const feedback = page.locator('#review');
  await expect(
    feedback.getByRole('heading', { name: msg('en', 'essays.review.title') }),
  ).toBeVisible();
  await expect(feedback.getByText('This is a local test answer.')).toBeVisible();
  await expect(feedback.getByText('You are over the word limit.')).toBeVisible();
  await expect(feedback.locator('del', { hasText: 'teh' })).toBeVisible();
  await expect(feedback.locator('ins', { hasText: 'the' })).toBeVisible();
  await expect(feedback.getByText(msg('en', 'essays.review.stale'))).toHaveCount(0);
  await expect(body(page)).toHaveValue(ESSAY);

  // An edit after the feedback marks it out of date.
  await body(page).fill(`${ESSAY} More words here.`);
  await page.getByRole('button', { name: msg('en', 'essays.save'), exact: true }).click();
  await expect(page.getByText(msg('en', 'essays.saved'))).toBeVisible();
  await expect(page.getByText(msg('en', 'essays.review.stale'))).toBeVisible();

  // The tracked item lists the essay.
  await page.goto(itemUrl);
  await page.getByRole('link', { name: 'Why this path' }).click();
  await expect(page).toHaveURL(/\/en\/my\/essays\/\d+$/);

  // Delete it.
  await page.getByLabel(msg('en', 'essays.delete.confirm')).check();
  await page.getByRole('button', { name: msg('en', 'essays.delete.button') }).click();
  await expect(page).toHaveURL(/\/en\/my\/essays\?deleted=1$/);
  await expect(page.getByText(msg('en', 'essays.deleted'))).toBeVisible();
  await expect(page.getByRole('heading', { name: msg('en', 'essays.empty.title') })).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('save, ask for feedback on a short draft, then on a full one', async ({ page }, info) => {
    await signInByEmail(page, uniqueEmail(info, 'essays-nojs'));
    await startEssay(page, 'Short one');
    await body(page).fill('Too short.');
    await page.getByRole('button', { name: msg('en', 'essays.review.button') }).click();
    await expect(page.getByRole('alert')).toContainText('Write at least 25 words');
    await expect(body(page)).toHaveValue('Too short.');
    await expect(page.getByText('Words: 2')).toBeVisible();

    await body(page).fill(ESSAY);
    await page.getByRole('button', { name: msg('en', 'essays.review.button') }).click();
    await expect(page.locator('#review').getByText('This is a local test answer.')).toBeVisible();
  });
});

test('essays need an account', async ({ page }) => {
  await page.goto('/en/my/essays');
  await expect(page).toHaveURL(/\/en\/sign-in/);
});
