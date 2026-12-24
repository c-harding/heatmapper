import { type Page } from '@playwright/test';

import { activitiesText, mockActivities, mockRoutes } from './data';
import {
  decide,
  failExchange,
  loadButton,
  logIn,
  openConsent,
  readSession,
  sessionFile,
  totals,
} from './helpers';
import { expect, test } from './test';

test('without activity:read_all, private activities are left out', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page, { untick: ['activity:read_all'] });

  const all = await mockActivities();
  const shown = all.filter((activity) => !activity.private);
  expect(shown.length).toBeLessThan(all.length);
  await expect(totals(page)).toHaveText(activitiesText(shown.length));
  await expect(loadButton(page)).toHaveAccessibleName('Reload');
});

test('without read_all, private routes are left out', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Routes' }).click();
  await loadButton(page).click();
  await logIn(page, { untick: ['read_all'] });

  const all = await mockRoutes();
  const shown = all.filter((route) => !route.private);
  expect(shown.length).toBeLessThan(all.length);
  await expect(totals(page)).toHaveText(`${shown.length} routes`);
});

test.describe('in Settings', () => {
  const settings = (page: Page) => page.locator('dialog[open]');
  const authoriseLink = (page: Page) =>
    settings(page).getByRole('button', { name: 'Authorise on Strava' });
  /** The permissions as a screen reader hears them, without the icons' names */
  const expectPermissions = (page: Page, ...items: string[]) =>
    expect(settings(page).getByRole('list')).toMatchAriaSnapshot(
      ['- list:', ...items.map((item) => `  - listitem: ${item}`)].join('\n'),
    );

  /** Signs in through Settings, leaving out the scopes in `untick` */
  async function signIn(page: Page, untick: string[] = []) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();
    await logIn(page, { untick });
    await expect(settings(page)).toBeVisible();
  }

  test('should show every permission as authorised after a full login', async ({ page }) => {
    await signIn(page);
    await expectPermissions(
      page,
      'Activities authorised',
      'Private activities authorised',
      'Private routes authorised',
    );
    await expect(authoriseLink(page)).toBeHidden();
  });

  test.describe('with permissions missing', () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, ['activity:read_all', 'read_all']);
      await expectPermissions(
        page,
        'Activities authorised',
        'Private activities not authorised',
        'Private routes not authorised',
      );
    });

    test('should authorise them on Strava, keeping the session', async ({ page, context }) => {
      const file = await sessionFile(context);
      await logIn(page, { prompt: authoriseLink(page) });

      await expectPermissions(
        page,
        'Activities authorised',
        'Private activities authorised',
        'Private routes authorised',
      );
      await expect(authoriseLink(page)).toBeHidden();
      expect(await sessionFile(context)).toBe(file);
      expect((await readSession(context)).stravaScope).toContain('activity:read_all');
    });

    test('should keep the permissions when authorising is cancelled', async ({ page }) => {
      const consent = await openConsent(page, { prompt: authoriseLink(page) });
      await decide(consent, 'Cancel');

      await expect(settings(page).getByRole('alert')).toBeHidden();
      await expect(authoriseLink(page)).toBeVisible();
    });

    test('should show an error when Strava is busy', async ({ page }) => {
      const consent = await openConsent(page, { prompt: authoriseLink(page) });
      await failExchange(consent, 503);
      await decide(consent, 'Authorize');

      await expect(settings(page).getByRole('alert')).toMatchAriaSnapshot(
        '- alert: Strava is busy, please try again in a few minutes',
      );
      await logIn(page, { prompt: authoriseLink(page) });
      await expect(authoriseLink(page)).toBeHidden();
    });
  });
});
