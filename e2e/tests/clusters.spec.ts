import { type BrowserContext, type Locator, type Page } from '@playwright/test';

import { activitiesText, CONTEXT_OPTIONS, type StravaActivity } from './data';
import {
  activitiesAsShown,
  expectAllActivities,
  loadButton,
  logIn,
  totals,
  waitForCache,
} from './helpers';
import { expect, newContext, test } from './test';

/** The rows of the network page, one for each cluster */
const clusters = (page: Page) => page.locator('[role=group][aria-labelledby]');

/** The number of activities a cluster's row counts */
async function clusterSize(cluster: Locator): Promise<number> {
  const text = await cluster
    .getByText(/^[\d,]+ activities$/)
    .first()
    .textContent();
  return Number(text?.replace(/\D/g, ''));
}

const profile = (page: Page) =>
  page.locator('label').filter({ hasText: 'Profile' }).locator('select');

test.describe('network', () => {
  test.describe.configure({ mode: 'serial' });

  let context: BrowserContext;
  let page: Page;
  let activities: StravaActivity[];

  test.beforeAll(async ({ browser }) => {
    context = await newContext(browser, CONTEXT_OPTIONS);
    page = await context.newPage();
    await page.goto('/');
    await loadButton(page).click();
    await logIn(page);
    await expectAllActivities(page);
    activities = await activitiesAsShown(page);
    await waitForCache(page, activities.length, { finished: true });
    await page.goto('/network');
    await expect(clusters(page).first()).toBeVisible();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('the clusters take in every activity once', async () => {
    await expect(page.getByRole('heading', { name: 'Network' })).toBeVisible();
    await expect(totals(page)).toHaveText(activitiesText(activities.length));

    const sizes = await Promise.all((await clusters(page).all()).map(clusterSize));
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(activities.length);
    // Largest first, leaving aside the disconnected at the end
    const named = (await clusters(page).last().textContent())?.includes('Disconnected')
      ? sizes.slice(0, -1)
      : sizes;
    expect(named).toEqual([...named].sort((a, b) => b - a));
  });

  test("a cluster's row selects the whole of it", async () => {
    const first = clusters(page).first();
    const size = await clusterSize(first);
    const count = first.getByText(/^[\d,]+ activities$/).first();
    await count.click();
    await expect(
      page.getByText(`${size.toLocaleString('en-GB')} activities selected`).first(),
    ).toBeVisible();

    await count.click({ modifiers: ['ControlOrMeta'] });
    await expect(totals(page)).toHaveText(activitiesText(activities.length));
  });

  test('a name stays with its cluster across a reload', async () => {
    await clusters(page).first().getByRole('button', { name: 'Name this cluster' }).click();
    await page.getByRole('textbox', { name: 'Cluster name' }).fill('Home loops');
    await page.keyboard.press('Enter');
    await expect(clusters(page).first()).toContainText('Home loops');

    await page.reload();
    await expect(clusters(page).first()).toContainText('Home loops');
    await expect(
      clusters(page).first().getByRole('button', { name: 'Rename Home loops' }),
    ).toBeVisible();
  });

  test('a profile clusters only the activities its filter lets through', async () => {
    const runs = activities.filter((activity) => activity.sport_type === 'Run').length;

    await profile(page).selectOption({ label: 'New profile…' });
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder('Running and walking').fill('Runs');
    await dialog
      .locator('label')
      .filter({ hasText: 'Sport type' })
      .locator('select')
      .selectOption({ label: 'Running' });
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expect(profile(page).locator('option:checked')).toHaveText('Runs');
    await expect(totals(page)).toHaveText(activitiesText(runs));

    // The name belongs to the other profile
    await expect(clusters(page).first()).not.toContainText('Home loops');

    await profile(page).selectOption({ label: 'All activities' });
    await expect(totals(page)).toHaveText(activitiesText(activities.length));
    await expect(clusters(page).first()).toContainText('Home loops');
  });

  test('a name the cluster is also known by can be forgotten', async () => {
    // A second name in the same cluster, as when two named clusters join
    await page.evaluate((anchor) => {
      const { profiles, active } = JSON.parse(localStorage.getItem('networkProfiles')!);
      const names = JSON.parse(localStorage.getItem('clusterNames')!);
      const profile = active ?? profiles[0].id;
      names[profile][anchor] = { name: 'Old loops', size: 1 };
      localStorage.setItem('clusterNames', JSON.stringify(names));
    }, activities[0].id_str);
    await page.reload();

    const first = clusters(page).first();
    await first
      .getByRole('button', { name: /Home loops/ })
      .first()
      .click();
    await expect(first.getByText('Also named')).toBeVisible();
    await first.getByRole('button', { name: 'Forget the name Old loops' }).click();
    await expect(first.getByText('Also named')).toBeHidden();
    await expect(first).toContainText('Home loops');

    await page.reload();
    await expect(clusters(page).first()).not.toContainText('Old loops');
  });
});
