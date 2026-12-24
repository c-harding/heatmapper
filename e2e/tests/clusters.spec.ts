import { type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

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

/** A browser of its own, signed in, with its activities loaded, on the network page */
async function openNetwork(
  browser: Browser,
  prepare?: (context: BrowserContext) => Promise<unknown>,
) {
  const context = await newContext(browser, CONTEXT_OPTIONS);
  await prepare?.(context);
  const page = await context.newPage();
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);
  await expectAllActivities(page);
  const activities = await activitiesAsShown(page);
  await waitForCache(page, activities.length, { finished: true });
  await page.goto('/network');
  await expect(clusters(page).first()).toBeVisible();
  return { context, page, activities };
}

interface NetworkData {
  profiles: { id: string; name: string }[];
  names: Record<string, Record<string, { name: string; created: number }>>;
}

/** What the server keeps of this browser's athlete's profiles and names */
const serverData = (page: Page) =>
  page.evaluate(async () => (await fetch('/api/network')).json() as Promise<NetworkData>);

test.describe('network', () => {
  test.describe.configure({ mode: 'serial' });

  let context: BrowserContext;
  let page: Page;
  let activities: StravaActivity[];

  test.beforeAll(async ({ browser }) => {
    ({ context, page, activities } = await openNetwork(browser));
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
    await page.evaluate(async (anchor) => {
      const { profiles, active } = JSON.parse(localStorage.getItem('networkProfiles')!);
      const change = {
        type: 'name',
        profile: active ?? profiles[0].id,
        anchor,
        // Named after the cluster's own, so it gives way
        name: { name: 'Old loops', created: Date.now() },
      };
      await fetch('/api/network', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: [change] }),
      });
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

  test("a name reaches the athlete's other browsers", async ({ browser }) => {
    const other = await openNetwork(browser);
    try {
      await expect(clusters(other.page).first()).toContainText('Home loops');
      await expect(profile(other.page).locator('option')).toHaveText([
        'All activities',
        'Runs',
        'New profile…',
      ]);

      // And one named there comes back here
      await clusters(other.page).first().getByRole('button', { name: 'Rename Home loops' }).click();
      await other.page.getByRole('textbox', { name: 'Cluster name' }).fill('Local loops');
      await other.page.keyboard.press('Enter');
      await expect
        .poll(async () => JSON.stringify((await serverData(other.page)).names))
        .toContain('Local loops');
    } finally {
      await other.context.close();
    }
    await page.reload();
    await expect(clusters(page).first()).toContainText('Local loops');
  });

  test('a browser that kept names before the server did sends them', async ({ browser }) => {
    const other = await openNetwork(browser, (context) =>
      context.addInitScript((anchor) => {
        // Before the first page only, as the app keeps its own from then on
        if (localStorage.getItem('networkProfiles')) return;
        localStorage.setItem(
          'networkProfiles',
          JSON.stringify({ profiles: [{ id: 'kept', name: 'Kept', filter: {} }], active: 'kept' }),
        );
        localStorage.setItem(
          'clusterNames',
          JSON.stringify({ kept: { [anchor]: { name: 'Kept loops', size: 1 } } }),
        );
      }, activities[1].id_str),
    );
    try {
      await expect
        .poll(async () => (await serverData(other.page)).profiles.map(({ name }) => name))
        .toContain('Kept');
      expect((await serverData(other.page)).names.kept).toEqual({
        // Kept from before names had a time, as the earliest
        [activities[1].id_str]: { name: 'Kept loops', created: 0 },
      });
      await expect(profile(other.page).locator('option')).toContainText(['All activities', 'Kept']);
    } finally {
      await other.context.close();
    }
  });

  test('profiles, names and named clusters are limited', async () => {
    // The profile kept by the browser before has reached this one too
    await page.reload();
    await expect(profile(page).locator('option')).toHaveText([
      'All activities',
      'Runs',
      'Kept',
      'New profile…',
    ]);

    for (const name of ['Fourth', 'Fifth']) {
      await profile(page).selectOption({ label: 'New profile…' });
      const dialog = page.getByRole('dialog');
      const field = dialog.getByPlaceholder('Running and walking');
      await field.fill(name.padEnd(150, '!'));
      await expect(field).toHaveValue(name.padEnd(100, '!'));
      await expect(dialog.getByRole('alert')).toHaveText(/up to 100 characters/);
      await dialog.getByRole('button', { name: 'Save' }).click();
    }
    await profile(page).selectOption({ label: 'New profile…' });
    await expect(page.getByRole('alert').filter({ hasText: 'Up to 5 profiles' })).toBeVisible();
    // Nothing is left of the dialogs' warnings
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(page.getByRole('dialog')).toBeHidden();

    // Nor does the server take a sixth from elsewhere
    await page.evaluate(() =>
      fetch('/api/network', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changes: [{ type: 'profile', profile: { id: 'sixth', name: 'Sixth', filter: {} } }],
        }),
      }),
    );
    expect((await serverData(page)).profiles).toHaveLength(5);

    // Nor more than 1,000 named clusters in a profile, in requests of up to 500 changes
    const counts = await page.evaluate(async () => {
      const send = (from: number, to: number) =>
        fetch('/api/network', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            changes: Array.from({ length: to - from }, (_, i) => ({
              type: 'name',
              profile: 'sixth-names',
              anchor: String(from + i),
              name: { name: `Cluster ${from + i}`, created: from + i },
            })),
          }),
        }).then((response) => response.json() as Promise<NetworkData>);
      await send(0, 500);
      await send(500, 1000);
      const last = await send(1000, 1001);
      return Object.keys(last.names['sixth-names']).length;
    });
    expect(counts).toBe(1000);
  });

  test('deleting a profile asks first, saying what goes with it', async () => {
    await profile(page).selectOption({ label: 'Runs' });
    await page.getByRole('button', { name: 'Edit profile' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();

    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete “Runs”?' });
    await expect(confirm).toContainText('It has no named clusters.');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByRole('dialog').filter({ hasText: 'Edit profile' })).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await confirm.getByRole('button', { name: 'Delete profile' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(profile(page).locator('option')).not.toContainText(['Runs']);
    await expect
      .poll(async () => (await serverData(page)).profiles.map(({ name }) => name))
      .not.toContain('Runs');
  });
});
