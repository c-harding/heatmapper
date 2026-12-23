import { type BrowserContext, type Page } from '@playwright/test';
import { readFile } from 'fs/promises';
import { join } from 'path';

import { CLIENT_URL, SESSIONS_DIR } from '../env';
import { mockActivities } from './data';
import {
  clearMockFailures,
  editSession,
  failMock,
  logIn,
  loginPrompt,
  readSession,
} from './helpers';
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

/** The browser session's token, from its cookie */
const cookieToken = async (context: BrowserContext) =>
  (await context.cookies()).find(({ name }) => name === 'token')?.value;

/** An iCalendar file's lines, unfolded */
const icalLines = (text: string) => text.replace(/\r\n[ \t]/g, '').split('\r\n');

/** Each event's properties, by name with any parameters, as `DTSTART;TZID=Europe/Berlin` */
function icalEvents(text: string): Map<string, string>[] {
  const events: Map<string, string>[] = [];
  let event: Map<string, string> | undefined;
  for (const line of icalLines(text)) {
    if (line === 'BEGIN:VEVENT') {
      event = new Map();
    } else if (line === 'END:VEVENT' && event) {
      events.push(event);
      event = undefined;
    } else if (event) {
      const colon = line.indexOf(':');
      event.set(line.slice(0, colon), line.slice(colon + 1));
    }
  }
  return events;
}

/** `2026-12-22T08:00:00Z`, Strava's local time, as iCalendar's `20261222T080000` */
const icalLocal = (stravaLocal: string) => stravaLocal.replace(/[-:]|Z$/g, '');

test.describe('the feed', () => {
  let address: string;

  test.beforeEach(async ({ page }) => {
    await createButton(page).click();
    address = await settings(page).getByLabel('Or add it by address:').inputValue();
  });

  /** The calendar's own session, named in its address */
  const calendarSession = async () => {
    const token = /\/calendar\/([0-9a-f-]+)\.ics$/.exec(address)![1];
    const file = join(SESSIONS_DIR, `${token}.json`);
    return JSON.parse(await readFile(file, 'utf-8')) as { stravaAccessToken: string };
  };

  test('should list every activity by its exact ID', async ({ page }) => {
    const response = await page.request.get(address);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/calendar');
    const events = icalEvents(await response.text());

    const activities = await mockActivities();
    const host = new URL(address).hostname;
    expect(events.map((event) => event.get('UID')).toSorted()).toEqual(
      activities.map(({ id_str }) => `${id_str}@${host}`).toSorted(),
    );
    expect(
      events.map((event) => event.get('URL;VALUE=URI') ?? event.get('URL')).toSorted(),
    ).toEqual(activities.map(({ id_str }) => `https://strava.com/activities/${id_str}`).toSorted());
  });

  test("should give each start in the activity's own time zone", async ({ page }) => {
    const text = await (await page.request.get(address)).text();
    const lines = icalLines(text);
    const [newest] = await mockActivities();
    const zone = newest.timezone.split(' ')[1];

    const event = icalEvents(text).find((event) => event.get('UID')?.startsWith(newest.id_str));
    expect(event?.get(`DTSTART;TZID=${zone}`)).toBe(icalLocal(newest.start_date_local));
    // RFC 5545 needs the zone defined, and the calendar takes the newest activity's
    expect(lines).toContain(`TZID:${zone}`);
    expect(lines).toContain(`X-WR-TIMEZONE:${zone}`);
  });

  test('should return 404 for an unknown token or a browser session', async ({ page, context }) => {
    const unknown = address.replace(/[0-9a-f-]+\.ics$/, `${crypto.randomUUID()}.ics`);
    expect((await page.request.get(unknown)).status()).toBe(404);

    const browserToken = await cookieToken(context);
    const browser = address.replace(/[0-9a-f-]+\.ics$/, `${browserToken}.ics`);
    expect((await page.request.get(browser)).status()).toBe(404);
  });

  test('should return 503 when Strava fails', async ({ page }) => {
    const { stravaAccessToken } = await calendarSession();
    await failMock(stravaAccessToken, 503, { path: '/api/v3/athlete/activities' });
    try {
      expect((await page.request.get(address)).status()).toBe(503);
    } finally {
      await clearMockFailures({ token: stravaAccessToken });
    }
  });
});
