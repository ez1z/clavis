/**
 * My Clav › Essays: start an essay for a tracked application, write and save
 * it, and delete it. Nothing goes to an AI. Plain forms: saving also works
 * without JavaScript, which the second test checks.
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

test('write an essay for a tracked application', async ({ page }, info) => {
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

  await page.getByRole('button', { name: msg('en', 'essays.save'), exact: true }).click();
  await expect(page.getByText(msg('en', 'essays.saved'))).toBeVisible();
  await expect(body(page)).toHaveValue(ESSAY);
  // No AI feedback is offered on an essay.
  await expect(page.getByRole('button', { name: /AI/ })).toHaveCount(0);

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

  test('start an essay and save it', async ({ page }, info) => {
    await signInByEmail(page, uniqueEmail(info, 'essays-nojs'));
    await startEssay(page, 'Short one');
    await body(page).fill('Too short.');
    await page.getByRole('button', { name: msg('en', 'essays.save'), exact: true }).click();
    await expect(page.getByText(msg('en', 'essays.saved'))).toBeVisible();
    await expect(body(page)).toHaveValue('Too short.');
    await expect(page.getByText('Words: 2')).toBeVisible();
  });
});

test('essays need an account', async ({ page }) => {
  await page.goto('/en/my/essays');
  await expect(page).toHaveURL(/\/en\/sign-in/);
});
