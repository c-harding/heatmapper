import { type Page } from '@playwright/test';

import { CLIENT_URL } from '../env';
import { editSession, failMock, logIn, loginPrompt, readSession } from './helpers';
import { expect, test } from './test';

const settingsButton = (page: Page) => page.getByRole('button', { name: 'Settings' });
/** A dialog by its own heading, which doesn't name it, and not one it holds */
const dialog = (page: Page, heading: string) =>
  page.locator('dialog').filter({ has: page.locator(':scope > h2', { hasText: heading }) });
const settings = (page: Page) => dialog(page, 'Settings');
const reconnect = (page: Page) => dialog(page, 'Reconnect to Strava');
const createButton = (page: Page) =>
  settings(page).getByRole('button', { name: 'Create calendar link' });

/** Closes and opens the Settings dialog, which fetches the user again */
async function reopenSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(settings(page)).toBeHidden();
  await settingsButton(page).click();
  // Opens once the user is fetched, which a test changing the session must not overtake
  await expect(settings(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // Signed in through Settings, which loads no activities, as no test here needs them
  await settingsButton(page).click();
  await logIn(page);
  // Every test signs in as the mock's one athlete, so a calendar can be left from another
  const deleted = await page.request.delete('/api/calendar', { headers: { origin: CLIENT_URL } });
  expect(deleted.status()).toBe(204);
  await reopenSettings(page);
});

test('should show the addresses once the link is created', async ({ page }) => {
  await createButton(page).click();

  await expect(
    settings(page).getByRole('button', { name: 'Subscribe in a calendar app' }),
  ).toBeVisible();
  await expect(settings(page).getByLabel('Or add it by address:')).toHaveValue(
    /^http:\/\/localhost:\d+\/calendar\/[0-9a-f-]{36}\.ics$/,
  );
  // Other tests' sessions can be left over, so only the calendar's mention is certain
  await expect(settings(page)).toContainText(/Apart from a calendar,|and a calendar\./);
});

const failures: [string, number | 'drop', string][] = [
  ['busy', 429, 'Strava is busy, please try again in a few minutes'],
  ['failing', 503, 'Cannot reach Strava, please try again later'],
  ['unreachable', 'drop', 'Cannot reach Strava, please try again later'],
];

for (const [name, status, message] of failures) {
  test(`should show an error when Strava is ${name}, and offer a retry`, async ({
    page,
    context,
  }) => {
    // Creating refreshes the session's tokens first
    const { stravaRefreshToken } = await readSession(context);
    await failMock(stravaRefreshToken!, status);

    await createButton(page).click();
    await expect(page.getByRole('alert')).toMatchAriaSnapshot(`- alert: ${message}`);

    await createButton(page).click();
    await expect(
      settings(page).getByRole('button', { name: 'Subscribe in a calendar app' }),
    ).toBeVisible();
  });
}

test('should reconnect a refused session, then create the link', async ({ page, context }) => {
  await editSession(context, (session) => {
    session.stravaRefreshToken = 'refused';
  });

  await createButton(page).click();
  await expect(settings(page)).toBeHidden();
  await expect(reconnect(page)).toContainText(
    'Your connection to Strava has expired, please reconnect.',
  );
  // Asked once, by the dialog, not by the sidebar as well
  await expect(loginPrompt(page)).toBeHidden();

  await logIn(page, {
    prompt: reconnect(page).getByRole('button', { name: 'Connect with Strava' }),
  });
  await expect(reconnect(page)).toBeHidden();
  await expect(
    settings(page).getByRole('button', { name: 'Subscribe in a calendar app' }),
  ).toBeVisible();
});

test('should create nothing when the reconnection is dismissed', async ({ page, context }) => {
  await editSession(context, (session) => {
    session.stravaRefreshToken = 'refused';
  });

  await createButton(page).click();
  await reconnect(page).getByRole('button', { name: 'Close' }).click();
  await expect(reconnect(page)).toBeHidden();
  // Cancelled, so not asked for in the sidebar instead
  await expect(loginPrompt(page)).toBeHidden();

  await settingsButton(page).click();
  await expect(createButton(page)).toBeVisible();
});

const confirmation = (page: Page) => dialog(page, 'Delete this calendar link?');

test.describe('with a link', () => {
  test.beforeEach(async ({ page }) => {
    await createButton(page).click();
    await expect(settings(page).getByRole('button', { name: 'Delete link' })).toBeVisible();
    await settings(page).getByRole('button', { name: 'Delete link' }).click();
    await expect(confirmation(page)).toContainText(
      'Calendars subscribed to it will stop updating.',
    );
  });

  test('should offer a new link after deleting', async ({ page }) => {
    await confirmation(page).getByRole('button', { name: 'Delete link' }).click();
    await expect(confirmation(page)).toBeHidden();
    await expect(createButton(page)).toBeVisible();
  });

  test('should keep the link when deleting is cancelled', async ({ page }) => {
    await confirmation(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmation(page)).toBeHidden();
    await expect(
      settings(page).getByRole('button', { name: 'Subscribe in a calendar app' }),
    ).toBeVisible();
  });

  test('should show an error and keep the link when deleting fails', async ({ page }) => {
    await page.route('/api/calendar', (route) =>
      route.request().method() === 'DELETE' ? route.fulfill({ status: 500 }) : route.fallback(),
    );
    await confirmation(page).getByRole('button', { name: 'Delete link' }).click();
    await expect(page.getByRole('alert')).toMatchAriaSnapshot(
      '- alert: Cannot delete the link, please try again later',
    );
    await expect(confirmation(page)).toBeVisible();

    await page.unroute('/api/calendar');
    await confirmation(page).getByRole('button', { name: 'Delete link' }).click();
    await expect(createButton(page)).toBeVisible();
  });
});
