/**
 * Find my match, step pages with JavaScript off: every step is a
 * plain form that posts and redirects; answers ride in a session cookie.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ownIpPerTest, signInByEmail, uniqueEmail } from './account.ts';
import { fill, msg } from './helpers.ts';
import { fakeTelegram, fromTelegram, launchUrl, telegramId } from './telegram.ts';

test.use({ javaScriptEnabled: false });
// Several tests sign in: each gets its own IP for the sign-in rate limits.
ownIpPerTest();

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

test("another account signing in on this browser doesn't get the answers", async ({
  page,
}, info) => {
  await signInByEmail(page, uniqueEmail(info, 'match-a'));
  await start(page);
  await pick(page, 'match.opt.start.next_year');
  await next(page);
  // A's session ends without a sign-out (it expired, or the Mini App signed
  // someone else in); B signs in. The match cookie still holds A's answers.
  await page.context().clearCookies({ name: 'clavis.session_token' });
  await signInByEmail(page, uniqueEmail(info, 'match-b'));
  await page.goto('/en/match');
  await expect(page.getByRole('button', { name: msg('en', 'match.start.student') })).toBeVisible();
  await page.goto('/en/match/know');
  await expect(page).toHaveURL(/\/en\/match$/);
});

test('answers begun signed out become the account’s once it uses them', async ({ page }, info) => {
  await start(page);
  await pick(page, 'match.opt.start.next_year');
  await next(page);
  await signInByEmail(page, uniqueEmail(info, 'match-claim-a'));
  // A sees them: from now on they are A's.
  await page.goto('/en/match/know');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.context().clearCookies({ name: 'clavis.session_token' });
  await signInByEmail(page, uniqueEmail(info, 'match-claim-b'));
  await page.goto('/en/match');
  await expect(page.getByRole('button', { name: msg('en', 'match.start.student') })).toBeVisible();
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

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

type Fields = Record<string, string | string[]>;

/** Answers every step by posting its form (the cookie is shared with the page). */
async function answerAll(page: Page, steps: [string, Fields][], role = 'student') {
  const post = async (path: string, fields: Fields) => {
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      for (const v of Array.isArray(value) ? value : [value]) body.append(name, v);
    }
    const response = await page.request.post(path, {
      data: body.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'http://localhost:4321',
      },
      maxRedirects: 0,
    });
    expect(response.status(), `${path}: ${await response.text()}`).toBe(303);
  };
  await post('/en/match', { role });
  for (const [step, fields] of steps) await post(`/en/match/${step}`, fields);
}

const COMMON: [string, Fields][] = [
  ['place', { place: 'any' }],
  ['language', { languages: 'any' }],
];
const known = (
  fields: string[],
  countries: string[] | 'any',
  extra: Partial<Record<string, Fields>> = {},
) =>
  [
    ['start', { start: 'next_year' }],
    ['know', { knowsMajor: 'yes' }],
    ['majors', { fields }],
    ['countries', { countries: countries === 'any' ? 'any' : countries }],
    ...COMMON,
    ['scores', extra['scores'] ?? { intent: 'skip' }],
    ['preyear', extra['preyear'] ?? { preYear: 'yes' }],
    ['budget', extra['budget'] ?? { budget: 'unsure' }],
    ['scholarship', { scholarship: 'no' }],
    ['priorities', { priorities: 'cost' }],
  ] as [string, Fields][];

test('not-sure activities steps work with JavaScript off, validate and keep picks', async ({
  page,
}) => {
  await start(page);
  await pick(page, 'match.opt.start.next_year');
  await next(page);
  await expect(page).toHaveURL(/\/match\/know$/);
  await pick(page, 'match.opt.know.no');
  await next(page);
  await expect(page).toHaveURL(/\/match\/subjects$/);
  await pick(page, 'match.subject.computers');
  await next(page);
  await expect(page).toHaveURL(/\/match\/activities_1$/);

  // Next with nothing chosen gives 422 and links to the first radio.
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST'),
    next(page),
  ]);
  expect(response.status()).toBe(422);
  const summary = page.getByRole('alert');
  await expect(summary).toContainText(msg('en', 'match.errorTitle'));
  await expect(
    summary.getByRole('link', { name: msg('en', 'match.error.pickOne') }),
  ).toHaveAttribute('href', '#m-activities-0');

  // Pick a couple of activities by role within their named groups.
  await page
    .getByRole('group', { name: msg('en', 'match.activity.program') })
    .getByRole('radio', { name: msg('en', 'match.reply.yes') })
    .check();
  await page
    .getByRole('group', { name: msg('en', 'match.activity.draw') })
    .getByRole('radio', { name: msg('en', 'match.reply.no') })
    .check();
  await next(page);
  await expect(page).toHaveURL(/\/match\/activities_2$/);

  // Back from activities_2 shows the picks still checked.
  await page.getByRole('link', { name: msg('en', 'match.back') }).click();
  await expect(page).toHaveURL(/\/match\/activities_1$/);
  await expect(
    page
      .getByRole('group', { name: msg('en', 'match.activity.program') })
      .getByRole('radio', { name: msg('en', 'match.reply.yes') }),
  ).toBeChecked();
  await expect(
    page
      .getByRole('group', { name: msg('en', 'match.activity.draw') })
      .getByRole('radio', { name: msg('en', 'match.reply.no') }),
  ).toBeChecked();

  // Forward again and pick on activities_2 to reach countries.
  await next(page);
  await expect(page).toHaveURL(/\/match\/activities_2$/);
  await page
    .getByRole('group', { name: msg('en', 'match.activity.bug') })
    .getByRole('radio', { name: msg('en', 'match.reply.maybe') })
    .check();
  await next(page);
  await expect(page).toHaveURL(/\/match\/countries$/);
});

test('not-sure path shows Majors for you and ranked programs with reasons', async ({ page }) => {
  await answerAll(page, [
    ['start', { start: 'next_year' }],
    ['know', { knowsMajor: 'no' }],
    ['subjects', { subjects: ['maths', 'computers'] }],
    ['activities_1', { a_program: 'yes' }],
    ['activities_2', { a_bug: 'yes' }],
    ['countries', { countries: 'any' }],
    ...COMMON,
    ['scores', { intent: 'skip' }],
    ['preyear', { preYear: 'yes' }],
    ['budget', { budget: 'unsure' }],
    ['scholarship', { scholarship: 'no' }],
    ['priorities', { priorities: 'short' }],
  ]);
  await page.goto('/en/match/results');
  await expect(
    page.getByRole('heading', { level: 2, name: msg('en', 'match.results.majors') }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: new RegExp(msg('en', 'field.computing')) }),
  ).toBeVisible();
  const cards = page.locator('.match-card');
  expect(await cards.count()).toBeGreaterThan(0);
  await expect(
    page.locator('.match-reasons').getByText(msg('en', 'match.reason.direct')).first(),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: msg('en', 'match.results.universities') }),
  ).toBeVisible();
});

test('the chance pill explains itself', async ({ page }) => {
  await answerAll(page, known(['business'], ['GB'], { scores: { toggles: '1', grade5: '4,2' } }));
  await page.goto('/en/match/results');
  const card = page.locator('.match-card', { hasText: 'Business Management' });
  const pill = card.locator('details.match-chance summary');
  await expect(pill).toHaveText(msg('en', 'match.chance.good'));
  await pill.click();
  await expect(card.locator('details.match-chance')).toContainText('4.2');
  await expect(card.locator('details.match-chance')).toContainText(
    msg('en', 'admission.competitive'),
  );
});

test('a weak profile never sees the very competitive demo program', async ({ page }) => {
  await answerAll(
    page,
    known(['engineering'], ['GB'], { scores: { toggles: '1', grade5: '3.9' } }),
  );
  await page.goto('/en/match/results');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mechanical Engineering' })).toHaveCount(0);
  // A strong profile sees it, as ambitious.
  await answerAll(
    page,
    known(['engineering'], ['GB'], { scores: { toggles: '1', grade5: '4.8' } }),
  );
  await page.goto('/en/match/results');
  const card = page.locator('.match-card', { hasText: 'Mechanical Engineering' });
  await expect(card.locator('details.match-chance summary')).toHaveText(
    msg('en', 'match.chance.ambitious'),
  );
});

test('major focus works without JavaScript', async ({ page }) => {
  await answerAll(page, [
    ['start', { start: 'next_year' }],
    ['know', { knowsMajor: 'no' }],
    ['subjects', { subjects: ['biology', 'economics'] }],
    ['activities_1', { a_patient: 'yes' }],
    ['activities_2', { a_body: 'yes' }],
    ['countries', { countries: 'any' }],
    ...COMMON,
    ['scores', { intent: 'skip' }],
    ['preyear', { preYear: 'yes' }],
    ['budget', { budget: 'unsure' }],
    ['scholarship', { scholarship: 'no' }],
    ['priorities', {}],
  ]);
  await page.goto('/en/match/results');
  const all = await page.locator('.match-card').count();
  await page.getByRole('button', { name: new RegExp(msg('en', 'field.medicine')) }).click();
  const focused = page.locator('.match-card');
  expect(await focused.count()).toBeGreaterThan(0);
  expect(await focused.count()).toBeLessThan(all);
  await expect(
    page.getByRole('button', { name: msg('en', 'match.results.allMajors') }),
  ).toBeVisible();
});

test('empty state suggests a bigger budget', async ({ page }) => {
  await answerAll(page, known(['social_sciences'], ['TR'], { budget: { budget: '5000' } }));
  await page.goto('/en/match/results');
  await expect(page.getByText(msg('en', 'match.results.emptyTitle'))).toBeVisible();
  await expect(page.getByText(/\$10,000/)).toBeVisible();
});

test.describe('with JavaScript on', () => {
  // axe runs in the page.
  test.use({ javaScriptEnabled: true });

  test('results: no serious axe issues', async ({ page }) => {
    await answerAll(page, known(['business', 'computing'], 'any'));
    await page.goto('/en/match/results');
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
    // The dark theme too (cookie).
    await page
      .context()
      .addCookies([{ name: 'clavis_theme', value: 'dark', url: 'http://localhost:4321' }]);
    await page.goto('/en/match/results');
    const dark = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      dark.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
    // A step page too.
    await page.goto('/en/match/scores');
    const step = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(
      step.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
    // The activities step too (on the not-sure path).
    await answerAll(page, [
      ['start', { start: 'next_year' }],
      ['know', { knowsMajor: 'no' }],
      ['subjects', { subjects: ['computers'] }],
    ]);
    await page.goto('/en/match/activities_1');
    const activities = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(
      activities.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
  });

  const stored = (page: Page) => page.evaluate(() => localStorage.getItem('clavis.quiz'));

  test('returning visitor gets See my matches and prefilled steps', async ({ page, context }) => {
    await answerAll(page, known(['computing'], 'any'));
    await page.goto('/en/match/results');
    await expect.poll(() => stored(page)).toContain('"computing"');
    // The browser closed: the session cookie is gone, the device kept the answers.
    await context.clearCookies();
    await page.goto('/en/match');
    await page.getByRole('button', { name: msg('en', 'match.start.seeMatches') }).click();
    await expect(page).toHaveURL(/\/en\/match\/results$/);
    await context.clearCookies();
    await page.goto('/en/match');
    await page.getByRole('button', { name: msg('en', 'match.start.change') }).click();
    await expect(page).toHaveURL(/\/match\/start$/);
    await expect(page.getByLabel(msg('en', 'match.opt.start.next_year'))).toBeChecked();
  });

  test('Home shows the top 3 after answering', async ({ page }) => {
    await answerAll(page, known(['computing', 'business'], 'any'));
    await page.goto('/en/match/results');
    await expect.poll(() => stored(page)).toContain('"business"');
    await page.goto('/en');
    const home = page.locator('.home-matches');
    await expect(home.locator('.match-card')).toHaveCount(3);
    await home.getByRole('button', { name: msg('en', 'match.results.seeAll') }).click();
    await expect(page).toHaveURL(/\/en\/match\/results$/);
  });

  test('signed in: answers reach the profile, and stay with that account', async ({
    page,
  }, info) => {
    await signInByEmail(page, uniqueEmail(info, 'match-profile'));
    await answerAll(page, known(['law'], ['GB']));
    await page.goto('/en/match/results');
    await expect
      .poll(
        async () =>
          ((await (await page.request.get('/api/me')).json()) as { quiz?: { fields?: string[] } })
            .quiz?.fields,
      )
      .toEqual(['law']);
    const me = (await (await page.request.get('/api/me')).json()) as { owner: string };
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('clavis.quiz.owner')))
      .toBe(me.owner);
    // Signing out forgets them on this device.
    await page.goto('/en/my/profile');
    await page.getByRole('button', { name: msg('en', 'profile.signOut') }).click();
    await expect(page).toHaveURL(/\/en$/);
    expect(await stored(page)).toBeNull();
  });

  test('a full list of picks disables the rest', async ({ page }) => {
    await answerAll(page, [
      ['start', { start: 'next_year' }],
      ['know', { knowsMajor: 'yes' }],
    ]);
    await page.goto('/en/match/majors');
    for (const field of ['law', 'arts', 'education']) {
      await page.getByLabel(msg('en', `field.${field}`)).check();
    }
    await expect(page.getByText(fill('en', 'match.picked', { n: 3, max: 3 }))).toBeVisible();
    await expect(page.getByLabel(msg('en', 'field.medicine'))).toBeDisabled();
    await page.getByLabel(msg('en', 'field.law')).uncheck();
    await expect(page.getByLabel(msg('en', 'field.medicine'))).toBeEnabled();
  });

  test('Telegram Back goes to the previous question', async ({ page }, info) => {
    await fakeTelegram(page);
    await page.goto(await launchUrl(telegramId(info), { lang: 'en' }));
    await expect(page).toHaveURL(/\/en$/);
    await page.goto('/en/match');
    await page.getByRole('button', { name: msg('en', 'match.start.student') }).click();
    await page.getByLabel(msg('en', 'match.opt.start.next_year')).check();
    await page.getByRole('button', { name: msg('en', 'match.next'), exact: true }).click();
    await expect(page).toHaveURL(/\/match\/know$/);
    await fromTelegram(page, 'back_button_pressed');
    await expect(page).toHaveURL(/\/match\/start$/);
    await expect(page.getByLabel(msg('en', 'match.opt.start.next_year'))).toBeChecked();
  });
});

test("Home's fragment: top matches as HTML from posted answers, never cached", async ({
  request,
}) => {
  const answers = {
    version: 2,
    role: 'student',
    start: 'next_year',
    knowsMajor: true,
    fields: ['computing'],
    subjects: [],
    work: [],
    countries: 'any',
    place: 'any',
    languages: ['any'],
    tests: { ielts: 7 },
    englishLevel: null,
    grade5: 4.5,
    preYear: 'yes',
    budgetUsd: null,
    scholarship: 'no',
    priorities: [],
  };
  const response = await request.post('/en/match/fragment', { data: { answers, limit: 2 } });
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('private, no-store');
  expect(response.headers()['x-robots-tag']).toBe('noindex');
  const html = await response.text();
  expect(html.match(/class="card match-card"/g)?.length).toBe(2);
  expect(html).not.toContain('<html');
  const bad = await request.post('/en/match/fragment', {
    data: { answers: { ...answers, grade5: 9 }, limit: 2 },
  });
  expect(bad.status()).toBe(400);
  const tooMany = await request.post('/en/match/fragment', { data: { answers, limit: 50 } });
  expect(tooMany.status()).toBe(400);
});
