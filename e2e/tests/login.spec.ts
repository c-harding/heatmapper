import { type Page } from '@playwright/test';

import {
  decide,
  expectAllActivities,
  failExchange,
  loadButton,
  logIn,
  loginPrompt,
  openConsent,
} from './helpers';
import { expect, newContext, test } from './test';

test('logging in through the popup loads every activity', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page);

  await expectAllActivities(page);
  await expect(loginPrompt(page)).toBeHidden();
});

test('cancelling on the consent form leaves the prompt', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  const consent = await openConsent(page);
  await decide(consent, 'Cancel');

  await expect(loginPrompt(page)).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
});

/** The error shown on the login prompt, as a screen reader hears it, without the icon's name */
const expectLoginError = (page: Page, message: string) =>
  expect(page.getByRole('alert')).toMatchAriaSnapshot(`- alert: ${message}`);

for (const [status, situation, message] of [
  [503, 'a 503 from Strava', 'Strava is busy, please try again in a few minutes'],
  [429, 'a 429 from Strava', 'Strava is busy, please try again in a few minutes'],
  ['drop', 'an unreachable Strava', 'Cannot reach Strava, please try again later'],
] as const) {
  test(`should handle ${situation} while logging in to load, and offer a retry`, async ({
    page,
  }) => {
    await page.goto('/');
    await loadButton(page).click();
    const consent = await openConsent(page);
    await failExchange(consent, status);
    await decide(consent, 'Authorize');
    await expectLoginError(page, message);

    await logIn(page);
    await expect(page.getByRole('alert')).toBeHidden();
    await expectAllActivities(page);
    await expect(loginPrompt(page)).toBeHidden();
  });
}

test('should offer a retry when logging in from Settings fails', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const consent = await openConsent(page);
  await failExchange(consent, 503);
  await decide(consent, 'Authorize');
  await expectLoginError(page, 'Strava is busy, please try again in a few minutes');

  await logIn(page);
  await expect(page.getByRole('link', { name: 'Mock Athlete' })).toBeVisible();
  await expect(loginPrompt(page)).toBeHidden();
});

test('a login in another browser clears the prompt and finishes the load', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await loadButton(page).click();
  // Clicking the prompt sets the cookie; the login itself happens elsewhere
  const consent = await openConsent(page);
  const url = consent.url();
  await consent.close();

  const elsewhere = await newContext(browser);
  const other = await elsewhere.newPage();
  await other.goto(url);
  await other.getByRole('button', { name: 'Authorize' }).click();
  await expect(other.getByText(/successful/)).toBeVisible();
  await elsewhere.close();

  await expect(loginPrompt(page)).toBeHidden();
  await expectAllActivities(page);
});

test('pressing Settings during a load shares its login', async ({ page }) => {
  await page.goto('/');
  await loadButton(page).click();
  const consent = await openConsent(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await consent.getByRole('button', { name: 'Authorize' }).click();

  await expect(page.getByRole('link', { name: 'Mock Athlete' })).toBeVisible();
  await expectAllActivities(page);
  await expect(loginPrompt(page)).toBeHidden();
});

test('unticking "Keep me signed in" keeps the login until the browser closes', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loadButton(page).click();
  await logIn(page, { keepSignedIn: false });
  await expectAllActivities(page);

  const [cookie] = (await context.cookies()).filter(({ name }) => name === 'token');
  expect(cookie.expires).toBe(-1);

  // The same browser session stays signed in, for the Settings button as for loads
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('link', { name: 'Mock Athlete' })).toBeVisible();
  await expect(loginPrompt(page)).toBeHidden();
});
