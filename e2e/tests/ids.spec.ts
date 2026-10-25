import { type Page } from '@playwright/test';

import { mockAthlete, mockRoutes } from './data';
import { activitiesAsShown, expectAllActivities, loadButton, logIn, totals } from './helpers';
import { expect, test } from './test';

/** Where the list's "View in Strava" links point, sorted */
const stravaLinks = (page: Page) =>
  page
    .getByTitle('View in Strava')
    .evaluateAll((anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href).toSorted(),
    );

// The mock's IDs are too large for a number, so a link built from `id` rather than `id_str` is wrong

test('activities link to Strava by their exact IDs', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  await expectAllActivities(page);

  const expected = (await activitiesAsShown(page)).map(
    ({ id_str }) => `https://www.strava.com/activities/${id_str}`,
  );
  expect(await stravaLinks(page)).toEqual(expected.toSorted());
});

test('routes link to Strava by their exact IDs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Routes' }).click();
  await loadButton(page).click();
  await logIn(page);

  const routes = await mockRoutes();
  await expect(totals(page)).toHaveText(`${routes.length} routes`);
  const expected = routes.map(({ id_str }) => `https://www.strava.com/routes/${id_str}`);
  expect(await stravaLinks(page)).toEqual(expected.toSorted());
});

test("the athlete's profile links to Strava by their exact ID", async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await logIn(page);

  const { id_str } = await mockAthlete();
  await expect(page.getByRole('link', { name: 'Mock Athlete' })).toHaveAttribute(
    'href',
    `https://www.strava.com/athletes/${id_str}`,
  );
});
