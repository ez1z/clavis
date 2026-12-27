/**
 * Ministry check page: search by name (any of the three languages for the
 * country), browse by country, link to the Clavis page, and work with
 * JavaScript off. Uses the demo list from the seed.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { fill, mainNavLink, msg } from './helpers.ts';

test('search finds a row and links to the Clavis page', async ({ page }) => {
  await page.goto('/ru/check');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(msg('ru', 'check.title'));
  await page.getByLabel(msg('ru', 'check.searchLabel')).fill('du4');
  await page.getByLabel(msg('ru', 'check.searchLabel')).press('Enter');
  await expect(page).toHaveURL(/\/ru\/check\?q=du4/);
  const row = page.locator('.results .row').filter({ hasText: 'Demo University 4 (DU4)' });
  await expect(row).toContainText('Россия');
  await expect(row).toContainText(msg('ru', 'check.passes'));
  await row.getByRole('link', { name: msg('ru', 'check.openInClavis') }).click();
  await expect(page).toHaveURL(/\/ru\/universities\/demo-university-4$/);
});

test('a name that is not on the list says so without claiming it is not approved', async ({
  page,
}) => {
  await page.goto('/en/check?q=nowhere+polytechnic');
  await expect(page.getByText(msg('en', 'check.notFound'))).toBeVisible();
  await expect(page.getByText(msg('en', 'check.notFoundPartial'))).toBeVisible();
});

test('browse by country, with source and last checked', async ({ page }) => {
  await page.goto('/tk/check');
  await page
    .getByRole('link', { name: /Türkiýe/ })
    .first()
    .click();
  await expect(page).toHaveURL(/country=TR/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    fill('tk', 'check.countryTitle', { country: 'Türkiýe' }),
  );
  await expect(page.locator('.results .row')).toHaveCount(2);
  await expect(
    page.locator('.results .row').filter({ hasText: msg('tk', 'check.fails') }),
  ).toHaveCount(1);
  await expect(
    page.locator('.about').getByRole('link', { name: msg('tk', 'common.source') }),
  ).toBeVisible();
});

test('no horizontal scroll and no serious accessibility issues', async ({ page }) => {
  await page.goto('/en/check?q=demo');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the search form still works', async ({ page }) => {
    await page.goto('/en/check');
    await page.getByLabel(msg('en', 'check.searchLabel')).fill('demo university 7');
    await page.getByLabel(msg('en', 'check.searchLabel')).press('Enter');
    await expect(page.locator('.results .row').first()).toContainText('Demo University 7');
  });
});

test('the main menu links to the page and marks it as current', async ({ page }, testInfo) => {
  await page.goto('/tk/search');
  await mainNavLink(page, testInfo.project.name, 'tk', 'ministry').click();
  await expect(page).toHaveURL(/\/tk\/check$/);
  await expect(mainNavLink(page, testInfo.project.name, 'tk', 'ministry')).toHaveAttribute(
    'aria-current',
    'page',
  );
});
