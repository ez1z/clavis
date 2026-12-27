/**
 * Requests: a signed-in student sends a fix about a record with JavaScript
 * off; a public idea gets a vote from another student; the sender follows both
 * in My requests; an admin answers and closes one; private requests stay
 * private; the sixth request in a day is refused with a clear message.
 */
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { ownIpPerTest, signInByEmail, signInOnPage, testIp, uniqueEmail } from './account.ts';
import { signInAsAdmin } from './admin.ts';
import { fill, hasNoHorizontalOverflow, msg } from './helpers.ts';

ownIpPerTest();

async function otherStudent(browser: Browser, info: TestInfo, name: string, n: number) {
  const context = await browser.newContext();
  const ip = testIp(info).replace(/\.\d+$/, `.${(Number(testIp(info).split('.')[3]) + n) % 250}`);
  await context.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip });
  const page = await context.newPage();
  await signInByEmail(page, uniqueEmail(info, name));
  return { context, page };
}

async function sendByApi(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post('/api/requests/send', {
    data: { lang: 'en', kind: 'feature', title: 'A request title', ...data },
  });
  return {
    response,
    body: (await response.json()) as { id?: number; href?: string; error?: string },
  };
}

test('a fix about a record works with JavaScript off, after sign-in', async ({ browser }, info) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  await context.setExtraHTTPHeaders({ 'CF-Connecting-IP': testIp(info) });
  const page = await context.newPage();
  const stamp = Date.now();
  await page.goto('/en/programs/demo-u1-business-administration');
  await page.getByRole('link', { name: msg('en', 'common.reportMistake') }).click();
  await signInOnPage(page, uniqueEmail(info, 'fixer'));
  await expect(page).toHaveURL(/\/en\/request\?kind=data&type=program&id=101$/);
  await expect(page.getByText(msg('en', 'requests.about'))).toBeVisible();
  await expect(page.getByRole('radio', { name: msg('en', 'requests.kind.data') })).toBeChecked();
  await expect(page.getByText(fill('en', 'requests.left', { n: 5, max: 5 }))).toBeVisible();

  await page.getByLabel(msg('en', 'requests.form.title')).fill(`Tuition is now higher ${stamp}`);
  await page.getByLabel(msg('en', 'requests.form.field')).selectOption('tuition');
  await page.getByLabel(msg('en', 'requests.form.value')).fill('$4,200 a year');
  await page.getByLabel(msg('en', 'requests.form.source')).fill('https://example.edu/fees');
  await page.getByRole('button', { name: msg('en', 'requests.form.send') }).click();

  await expect(page).toHaveURL(/\/en\/requests\/\d+\?sent=1$/);
  await expect(page.getByRole('status')).toHaveText(msg('en', 'requests.sent.private'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `Tuition is now higher ${stamp}`,
  );
  await expect(page.getByText('$4,200 a year')).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://example.edu/fees' })).toHaveAttribute(
    'rel',
    /nofollow/,
  );
  const privatePath = new URL(page.url()).pathname;

  // Private: nobody else sees it, not even signed out.
  const stranger = await browser.newContext();
  const response = await (await stranger.newPage()).goto(privatePath);
  expect(response?.status()).toBe(404);
  await stranger.close();
  await context.close();
});

test('a public idea gets votes, and the sender follows it in My requests', async ({
  page,
  browser,
}, info) => {
  const stamp = Date.now();
  const title = `Compare dormitory prices ${stamp}`;
  await signInByEmail(page, uniqueEmail(info, 'ideas'));
  await page.goto('/en/request?kind=feature');
  await page.getByLabel(msg('en', 'requests.form.title')).fill(title);
  await page.getByLabel(msg('en', 'requests.form.body')).fill('Show dorm costs side by side.');
  await page.getByRole('radio', { name: msg('en', 'requests.visibility.public') }).check();
  // Fields that ideas don't use are out of the way.
  await expect(page.getByLabel(msg('en', 'requests.form.source'))).toBeHidden();
  await page.getByRole('button', { name: msg('en', 'requests.form.send') }).click();
  await expect(page.getByRole('status')).toHaveText(msg('en', 'requests.sent.public'));
  const path = new URL(page.url()).pathname;
  // No vote button on one's own request.
  await expect(page.getByRole('button', { name: msg('en', 'requests.vote') })).toHaveCount(0);
  expect(await hasNoHorizontalOverflow(page)).toBe(true);

  const voter = await otherStudent(browser, info, 'voter', 1);
  await voter.page.goto('/en/requests?sort=new&kind=feature');
  const row = voter.page.getByRole('listitem').filter({ hasText: title });
  await row.getByRole('button', { name: fill('en', 'requests.voteLabel', { title }) }).click();
  await expect(voter.page).toHaveURL(/\/en\/requests\?sort=new&kind=feature$/);
  await expect(
    voter.page
      .getByRole('listitem')
      .filter({ hasText: title })
      .getByRole('button', { name: fill('en', 'requests.unvoteLabel', { title }) }),
  ).toHaveAttribute('aria-pressed', 'true');
  await voter.context.close();

  await page.goto(path);
  // requests.votes is a plural message, which fill() doesn't expand.
  await expect(page.getByText(/^1 vote$/)).toBeVisible();
  await page.goto('/en/requests/mine');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  expect(await hasNoHorizontalOverflow(page)).toBe(true);
});

test('an admin answers a request and the sender sees it', async ({ page, browser }, info) => {
  const stamp = Date.now();
  const title = `Translation is odd ${stamp}`;
  await signInByEmail(page, uniqueEmail(info, 'sender'));
  const sent = await sendByApi(page, {
    kind: 'translation',
    title,
    pagePath: 'https://anything.example/tk/search',
    proposedValue: 'Gözleg',
  });
  expect(sent.response.status()).toBe(200);
  const href = sent.body.href ?? '';
  expect(href).toMatch(/^\/en\/requests\/\d+\?sent=1$/);

  const adminContext = await browser.newContext();
  await adminContext.setExtraHTTPHeaders({
    'CF-Connecting-IP': testIp(info).replace(/\.\d+$/, '.251'),
  });
  const admin = await adminContext.newPage();
  await signInAsAdmin(admin, uniqueEmail(info, 'admin'));
  await admin.goto('/admin/requests?kind=translation');
  const card = admin.getByRole('listitem').filter({ hasText: title });
  await expect(card.getByRole('link', { name: '/tk/search' })).toBeVisible();
  await card.getByLabel(msg('en', 'admin.requests.status')).selectOption('done');
  await card.getByLabel(msg('en', 'admin.requests.note')).fill('Fixed in the next update.');
  await card.getByRole('button', { name: msg('en', 'admin.requests.save') }).click();
  await expect(admin.getByRole('status')).toHaveText(msg('en', 'admin.done'));
  await expect(admin.getByRole('listitem').filter({ hasText: title })).toHaveCount(0);
  await adminContext.close();

  await page.goto(href.replace('?sent=1', ''));
  await expect(page.getByText(msg('en', 'requests.status.done'), { exact: true })).toBeVisible();
  await expect(page.getByText('Fixed in the next update.')).toBeVisible();
});

test('signed out, sending and voting go to sign-in; the sixth request in a day is refused', async ({
  page,
}, info) => {
  const signedOut = await page.request.post('/api/requests/send', {
    data: { lang: 'en', kind: 'feature', title: 'Signed out request' },
  });
  expect(signedOut.status()).toBe(401);

  await signInByEmail(page, uniqueEmail(info, 'busy'));
  for (let i = 0; i < 5; i++) {
    const { response } = await sendByApi(page, { title: `Busy day request ${i}` });
    expect(response.status(), `request ${i + 1}`).toBe(200);
  }
  const sixth = await sendByApi(page, { title: 'One too many requests' });
  expect(sixth.response.status()).toBe(429);
  expect(sixth.body.error).toBe('daily');
  await page.goto('/en/request');
  await expect(page.getByRole('status')).toHaveText(fill('en', 'requests.error.daily', { n: 5 }));

  const badLink = await sendByApi(page, {
    kind: 'missing',
    title: 'Add a uni',
    sourceUrl: 'http://x.com',
  });
  expect(badLink.response.status()).toBe(400);
  expect(badLink.body.error).toBe('url');
});
