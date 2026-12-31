import { DAY, MOCK_NOW } from '../env';
import {
  activityCount,
  expectAllActivities,
  loadButton,
  logIn,
  mockRequests,
  shownCount,
  totals,
  waitForCache,
} from './helpers';
import { expect, test } from './test';

test('gear is fetched once and shown with the activity distance', async ({ page }) => {
  const since = new Date();
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  await expectAllActivities(page);

  const gear = (await mockRequests(since, '/api/v3/gear/')).map(({ path }) => path);
  expect(gear.sort()).toEqual(
    ['b', 'g']
      .flatMap((kind) => [1, 2, 3, 4, 5, 6, 7].map((n) => `/api/v3/gear/${kind}${n}`))
      .sort(),
  );

  const rows = page.locator('.sidebar-item-list > *');
  const ride = rows.filter({ hasText: 'Monday ride' }).first();
  await expect(ride.getByText('Monday bike')).toBeVisible();
  await expect(ride.getByText(/\d km/)).toBeVisible();
  await expect(rows.filter({ hasText: 'Sunday run' }).first()).toContainText('Sunday shoes');
});

test('a second load only asks for activities since the newest', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  await expectAllActivities(page);

  await waitForCache(page, activityCount(), { finished: true });

  // After a page reload the button offers a partial load again
  await page.reload();
  const since = new Date();
  await loadButton(page).click();
  await expect(loadButton(page)).toHaveAccessibleName('Reload');

  const requests = await mockRequests(since, '/api/v3/athlete/activities');
  expect(requests.length).toBeGreaterThan(0);
  for (const { query } of requests) {
    expect(Number(query.after) * 1000).toBeGreaterThan(MOCK_NOW - 2 * DAY);
  }
});

test('with localStorage blocked, a second load still uses the cache', async ({ page, context }) => {
  await context.addInitScript(() => {
    const real = window.localStorage;
    // Except within Pinia's calls: its devtools read it in development builds only, and the app
    // would not start without. That lets through every store's setup too, so this blocks what is
    // read later, such as the cache's meta, not the settings the stores start from.
    Object.defineProperty(window, 'localStorage', {
      get() {
        if (new Error().stack?.includes('pinia')) return real;
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  await expectAllActivities(page);
  await waitForCache(page, activityCount(), { finished: true });

  await page.reload();
  const since = new Date();
  await loadButton(page).click();
  await expect(loadButton(page)).toHaveAccessibleName('Reload');

  const requests = await mockRequests(since, '/api/v3/athlete/activities');
  expect(requests.length).toBeGreaterThan(0);
  for (const { query } of requests) {
    expect(Number(query.after) * 1000).toBeGreaterThan(MOCK_NOW - 2 * DAY);
  }
});

test('an interrupted load carries on below what it covered', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  // One or two pages in, of four
  await expect(totals(page)).toHaveText(/^[2-5]\d\d activities$/);
  await page.getByRole('button', { name: 'Cancel' }).click();
  const loaded = await shownCount(page);
  expect(loaded).toBeLessThan(activityCount());
  await waitForCache(page, loaded);

  await page.reload();
  const since = new Date();
  await loadButton(page).click();
  await expectAllActivities(page);

  // Only what is newer than the cache, and what is older than its first page
  const requests = await mockRequests(since, '/api/v3/athlete/activities');
  const recent = ({ query }: { query: Record<string, string> }) =>
    Number(query.after) * 1000 > MOCK_NOW - 2 * DAY;
  const older = ({ query }: { query: Record<string, string> }) =>
    Number(query.before) * 1000 < MOCK_NOW - 150 * DAY;
  expect(requests.some(older)).toBe(true);
  for (const request of requests) expect(recent(request) || older(request)).toBe(true);
});

test('mock-strava: routes load ten for each type', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Routes' }).click();
  await loadButton(page).click();
  await logIn(page);

  await expect(totals(page)).toHaveText('30 routes');
});
