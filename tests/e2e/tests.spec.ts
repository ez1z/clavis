/**
 * Where to take each test: an admin adds a centre with its dates, the test
 * page lists it (JavaScript off), and a program that asks for the test links
 * to it from Requirements.
 */
import { expect, test } from '@playwright/test';
import { ownIpPerTest, uniqueEmail } from './account.ts';
import { signInAsAdmin } from './admin.ts';
import { msg } from './helpers.ts';

ownIpPerTest();

const inDays = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('an admin adds a test centre; the test page and a program show it', async ({
  page,
  browser,
}, info) => {
  const name = `E2E SAT centre ${info.project.name} ${Date.now()}`;
  await signInAsAdmin(page, uniqueEmail(info, 'admin-tests'));
  await page.goto('/admin/tests/new');
  await page.getByLabel(msg('en', 'admin.tests.test')).selectOption('sat');
  await page.getByLabel(msg('en', 'admin.tests.name')).fill(name);
  await page.locator('#f-place_en').fill('Ashgabat, Turkmenistan');
  await page.getByLabel(msg('en', 'admin.tests.country')).fill('TM');
  await page.getByLabel(msg('en', 'admin.tests.feeAmount')).fill('111');
  await page.getByLabel(msg('en', 'admin.tests.feeCurrency')).fill('USD');
  await page
    .getByLabel(msg('en', 'admin.tests.dates'))
    .fill(`${inDays(40)} | ${inDays(25)} | ${inDays(53)}\nnot a date`);
  await page.getByLabel(msg('en', 'admin.field.sourceUrl')).fill('https://example.org/sat');
  await page.getByLabel(msg('en', 'admin.field.published')).check();
  await page.getByRole('button', { name: msg('en', 'admin.create'), exact: true }).click();
  // The bad line is pointed out and nothing is saved.
  await expect(page.getByRole('alert').first()).toBeVisible();
  await page
    .getByLabel(msg('en', 'admin.tests.dates'))
    .fill(`${inDays(40)} | ${inDays(25)} | ${inDays(53)}`);
  await page.getByRole('button', { name: msg('en', 'admin.create'), exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: msg('en', 'admin.saved') }),
  ).toBeVisible();
  const editUrl = page.url().replace(/\?.*$/, '');

  try {
    const noJs = await browser.newContext({ javaScriptEnabled: false });
    const reader = await noJs.newPage();
    await reader.goto('/en/tests/sat');
    const card = reader.locator('article').filter({ hasText: name });
    await expect(card).toBeVisible();
    await expect(card.getByText('Ashgabat, Turkmenistan')).toBeVisible();
    await expect(card.getByText(/111/)).toBeVisible();
    await expect(card.getByText(msg('en', 'tests.registerBy').split('{')[0] ?? '')).toBeVisible();
    await expect(card.getByRole('link', { name: msg('en', 'common.source') })).toBeVisible();

    // Computer Engineering asks for SAT.
    await reader.goto('/en/programs/demo-u1-computer-engineering');
    const link = reader.getByRole('link', { name: msg('en', 'tests.whereIn.turkmenistan') });
    await expect(link).toHaveAttribute('href', '/en/tests/sat');
    await noJs.close();
  } finally {
    await page.goto(editUrl);
    await page.getByLabel(msg('en', 'admin.delete.confirm')).check();
    await page.getByRole('button', { name: msg('en', 'admin.delete.button') }).click();
    await expect(page.getByText(msg('en', 'admin.deleted'))).toBeVisible();
  }
});
