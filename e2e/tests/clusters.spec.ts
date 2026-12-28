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
async function openNetwork(browser: Browser) {
  const context = await newContext(browser, CONTEXT_OPTIONS);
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
  names: Record<string, Record<string, { name: string; created: number; at: [number, number] }>>;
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

  test('an unnamed cluster is offered the town it is centred on', async () => {
    const first = clusters(page).first();
    await expect(first.getByRole('button', { name: 'Name it Munich' })).toBeVisible();
    await expect(first).toContainText('Munich');
    await expect(page.getByText('Suggested names from GeoNames')).toBeVisible();

    // Offering it keeps nothing for the athlete
    expect(await serverData(page)).toEqual({ profiles: [], names: {} });

    // The town starts off the field when naming it
    await first.getByRole('button', { name: 'Name this cluster' }).click();
    await expect(page.getByRole('textbox', { name: 'Cluster name' })).toHaveValue('Munich');
    await page.keyboard.press('Escape');
    await expect(first.getByRole('button', { name: 'Name it Munich' })).toBeVisible();
  });

  test('a name stays with its cluster across a reload', async () => {
    // Nothing is kept for the athlete before they name something
    expect(await serverData(page)).toEqual({ profiles: [], names: {} });

    await clusters(page).first().getByRole('button', { name: 'Name this cluster' }).click();
    await page.getByRole('textbox', { name: 'Cluster name' }).fill('Home loops');
    await page.keyboard.press('Enter');
    await expect(clusters(page).first()).toContainText('Home loops');

    // Then the profile goes with the name, which is kept at a point rather than an activity
    await expect
      .poll(async () => (await serverData(page)).profiles.map(({ name }) => name))
      .toEqual(['All activities']);
    const [names] = Object.values((await serverData(page)).names);
    expect(Object.values(names)).toEqual([
      {
        name: 'Home loops',
        created: expect.any(Number),
        at: [expect.any(Number), expect.any(Number)],
      },
    ]);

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

    // The name belongs to the other profile, so here the town is offered, and a tick takes it
    await expect(clusters(page).first()).not.toContainText('Home loops');
    await clusters(page).first().getByRole('button', { name: 'Name it Munich' }).click();
    await expect(
      clusters(page).first().getByRole('button', { name: 'Rename Munich' }),
    ).toBeVisible();
    await expect
      .poll(async () => JSON.stringify((await serverData(page)).names))
      .toContain('"Munich"');

    // Without its name it is offered the town again
    await clusters(page).first().getByRole('button', { name: 'Rename Munich' }).click();
    await page.getByRole('textbox', { name: 'Cluster name' }).fill('');
    await page.keyboard.press('Enter');
    await clusters(page).first().getByRole('button', { name: 'Name it Munich' }).click();
    await expect(
      clusters(page).first().getByRole('button', { name: 'Rename Munich' }),
    ).toBeVisible();

    await profile(page).selectOption({ label: 'All activities' });
    await expect(totals(page)).toHaveText(activitiesText(activities.length));
    await expect(clusters(page).first()).toContainText('Home loops');
  });

  test('a name the cluster is also known by can be forgotten', async () => {
    // A second name in the same cluster, as when two named clusters join
    const [[profileId, names]] = Object.entries((await serverData(page)).names);
    const [{ at }] = Object.values(names);
    await page.evaluate(
      async ({ profile, at }) => {
        const change = {
          type: 'name',
          profile,
          key: 'old',
          // At the same point, and named after the cluster's own, so it gives way
          name: { name: 'Old loops', created: Date.now(), at },
        };
        await fetch('/api/network', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ changes: [change] }),
        });
      },
      { profile: profileId, at },
    );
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

  test('profiles, names and named clusters are limited', async () => {
    await expect(profile(page).locator('option')).toHaveText([
      'All activities',
      'Runs',
      'New profile…',
    ]);

    for (const name of ['Third', 'Fourth', 'Fifth']) {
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
              key: String(from + i),
              name: { name: `Cluster ${from + i}`, created: from + i, at: [0, 0] },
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
    await expect(confirm).toContainText('Its 1 named cluster will be deleted with it');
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

  test("resetting a profile's names asks first, and takes them all away", async () => {
    await profile(page).selectOption({ label: 'All activities' });
    await expect(clusters(page).first()).toContainText('Local loops');
    await page.getByRole('button', { name: 'Edit profile' }).click();
    await expect(page.getByRole('dialog')).toContainText(
      /\d+ clusters?, [1-9]\d* with (a name|names)/,
    );
    await page.getByRole('dialog').getByRole('button', { name: 'Reset names' }).click();

    const confirm = page
      .getByRole('dialog')
      .filter({ hasText: 'Reset names in “All activities”?' });
    await expect(confirm).toContainText(/will lose (its name|their names)/);
    await confirm.getByRole('button', { name: 'Reset names' }).click();
    await expect(confirm).toBeHidden();
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Reset names' }),
    ).toBeHidden();
    await expect(page.getByRole('dialog')).toContainText(/\d+ clusters?, 0 with names/);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    await expect(clusters(page).first()).not.toContainText('Local loops');
    await expect
      .poll(async () => JSON.stringify((await serverData(page)).names))
      .not.toContain('Local loops');
  });
});

test('a cluster centred where there is no town is offered those at its other centres', async ({
  browser,
}) => {
  // Half the mountain athlete's activities start at a summit with no town near it, the others
  // in the towns below, Garmisch-Partenkirchen more than Mittenwald
  const context = await newContext(browser, CONTEXT_OPTIONS);
  try {
    const page = await context.newPage();
    await page.goto('/');
    await loadButton(page).click();
    await logIn(page, { athlete: 'Mountain Athlete' });
    await expect(loadButton(page)).toHaveAccessibleName('Reload');
    await page.goto('/network');
    const first = clusters(page).first();

    await first.getByRole('button', { name: 'Name it Garmisch-Partenkirchen' }).click();
    const kept = async () =>
      Object.values((await serverData(page)).names).flatMap((names) => Object.values(names));
    // Kept at the town's centre rather than the summit's
    await expect
      .poll(async () => (await kept()).map(({ name, at }) => [name, at.map(Math.round)]))
      .toEqual([['Garmisch-Partenkirchen', [47, 11]]]);
    const [garmisch] = await kept();
    expect(garmisch.at[1]).toBeCloseTo(11.0958, 2);

    // Renaming offers the town at each of its centres, the name it has marked
    await first.getByRole('button', { name: 'Rename Garmisch-Partenkirchen' }).click();
    await expect(first.getByRole('button', { pressed: true })).toHaveText(/Garmisch-Partenkirchen/);
    await first.getByRole('button', { pressed: false }).filter({ hasText: 'Mittenwald' }).click();
    await expect(page.getByRole('textbox', { name: 'Cluster name' })).toHaveValue('Mittenwald');
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await kept()).map(({ name, at }) => [name, at[1].toFixed(2)]))
      .toEqual([['Mittenwald', '11.26']]);
  } finally {
    await context.close();
  }
});

test('a cluster with no town to suggest says which countries it is in', async ({ browser }) => {
  // The other athlete's activities are around London, where the places file has no town
  const context = await newContext(browser, CONTEXT_OPTIONS);
  try {
    const page = await context.newPage();
    await page.goto('/');
    await loadButton(page).click();
    await logIn(page, { athlete: 'Other Athlete' });
    await expect(loadButton(page)).toHaveAccessibleName('Reload');
    await page.goto('/network');
    await expect(clusters(page).first()).toContainText('Unnamed · GB');
    await expect(
      clusters(page)
        .first()
        .getByRole('button', { name: /^Name it/ }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
