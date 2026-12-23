import { type BrowserContext, type Page } from '@playwright/test';
import { access, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';

import { CLIENT_URL, SESSIONS_DIR } from '../env';
import { mockActivities } from './data';
import {
  clearMockFailures,
  failMock,
  logIn,
  loginPrompt,
  mockRequests,
  openConsent,
  readSession,
  type Session,
  sessionFile,
} from './helpers';
import { expect, test } from './test';

const settingsButton = (page: Page) => page.getByRole('button', { name: 'Settings' });
/** A dialog by its own heading, which doesn't name it, and not one it holds */
const dialog = (page: Page, heading: string) =>
  page.locator('dialog').filter({ has: page.locator(':scope > h2', { hasText: heading }) });
const settings = (page: Page) => dialog(page, 'Settings');
const createButton = (page: Page) =>
  settings(page).getByRole('button', { name: 'Connect with Strava' });
const subscribeButton = (page: Page) =>
  settings(page).getByRole('button', { name: 'Subscribe in a calendar app' });

/** Creates the link, logging in to Strava on the calendar's behalf */
async function createLink(page: Page) {
  await logIn(page, { prompt: createButton(page) });
  await expect(subscribeButton(page)).toBeVisible();
}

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
  await expect(settings(page)).toContainText('Create calendar link:');
  await createLink(page);

  await expect(settings(page).getByLabel('Or add it by address:')).toHaveValue(
    /^http:\/\/localhost:\d+\/calendar\/[0-9a-f-]{36}\.ics$/,
  );
  // Other tests' sessions can be left over, so only the calendar's mention is certain
  await expect(settings(page)).toContainText(/Apart from a calendar,|and a calendar\./);
  // The calendar's login is not the browser's, so the sidebar asks for nothing
  await expect(loginPrompt(page)).toBeHidden();
});

test('should use a separate Strava login for the calendar', async ({ page, context }) => {
  const browser = await readSession(context);
  const cookie = await cookieToken(context);
  await createLink(page);

  const address = await settings(page).getByLabel('Or add it by address:').inputValue();
  const calendar = await calendarSession(address);
  expect(calendar.stravaRefreshToken).not.toBe(browser.stravaRefreshToken);
  expect(await cookieToken(context)).toBe(cookie);
  expect((await readSession(context)).stravaRefreshToken).toBe(browser.stravaRefreshToken);
});

test('should not request routes for the calendar', async ({ page }) => {
  const consent = await openConsent(page, { prompt: createButton(page) });
  const scope = (value: string) => consent.locator(`input[type=checkbox][value="${value}"]`);
  await expect(scope('activity:read_all')).toBeVisible();
  await expect(scope('read_all')).toHaveCount(0);
  await consent.close();
});

/** Clicks a button on the consent form, and waits for the login window to close */
async function decide(consent: Page, button: 'Authorize' | 'Cancel') {
  // Listened for first, as the window can close before the click returns
  const closed = consent.waitForEvent('close');
  await consent.getByRole('button', { name: button }).click();
  await closed;
}

/** Makes the mock fail the exchange of the code that the consent form is about to send back */
async function failExchange(consent: Page, status: number | 'drop') {
  await consent.route(/\/oauth\/authorize\?/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch({ maxRedirects: 0 });
    const code = new URL(response.headers().location).searchParams.get('code');
    await failMock(code!, status, { path: '/oauth/token' });
    await route.fulfill({ response });
  });
}

const connectError = (page: Page) => settings(page).getByRole('alert');
/** The error shown on the connect button, as a screen reader hears it, without the icon's name */
const expectConnectError = (page: Page, message: string) =>
  expect(connectError(page)).toMatchAriaSnapshot(`- alert: ${message}`);

test('should reject a login as another athlete', async ({ page }) => {
  const consent = await openConsent(page, { prompt: createButton(page) });
  await consent.getByLabel('Sign in as').selectOption({ label: 'Other Athlete' });
  await decide(consent, 'Authorize');

  await expectConnectError(
    page,
    'Signed in to Strava as someone else, please try again as yourself',
  );
  await expect(createButton(page)).toBeVisible();
});

test('should do nothing when the login is cancelled', async ({ page }) => {
  const consent = await openConsent(page, { prompt: createButton(page) });
  await decide(consent, 'Cancel');

  await expect(createButton(page)).toBeVisible();
  await expect(connectError(page)).toBeHidden();
});

for (const [status, situation, message] of [
  [503, 'a 503 from Strava', 'Strava is busy, please try again in a few minutes'],
  [429, 'a 429 from Strava', 'Strava is busy, please try again in a few minutes'],
  ['drop', 'an unreachable Strava', 'Cannot reach Strava, please try again later'],
] as const) {
  test(`should handle ${situation} and offer a retry`, async ({ page }) => {
    const consent = await openConsent(page, { prompt: createButton(page) });
    await failExchange(consent, status);
    await decide(consent, 'Authorize');
    await expectConnectError(page, message);

    await createLink(page);
  });
}

test('should ask a signed-out browser to sign in again', async ({ page, context }) => {
  await rm(await sessionFile(context));

  const popup = page.waitForEvent('popup');
  await createButton(page).click();
  const window = await popup;
  await expectConnectError(page, 'You are no longer signed in, please sign in again');
  expect(window.isClosed()).toBe(true);
});

test('should explain the error in a login window opened directly', async ({ page, context }) => {
  await rm(await sessionFile(context));

  const window = await context.newPage();
  await window.goto('/api/calendar/connect');
  await expect(window).toHaveTitle('Sign in again');
  await expect(window.getByText('You are no longer signed in')).toBeVisible();
  await window.close();
});

test('should refuse a connect request from another site', async ({ page }) => {
  const response = await page.request.get('/api/calendar/connect', {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
});

const confirmation = (page: Page) => dialog(page, 'Delete this calendar link?');

test.describe('with a link', () => {
  test.beforeEach(async ({ page }) => {
    await createLink(page);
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
    await expect(subscribeButton(page)).toBeVisible();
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

/** The file of the calendar's own session, named in its address */
function calendarSessionFile(address: string): string {
  const token = /\/calendar\/([0-9a-f-]+)\.ics$/.exec(address)![1];
  return join(SESSIONS_DIR, `${token}.json`);
}

/** The calendar's own session, named in its address */
async function calendarSession(address: string): Promise<Session> {
  return JSON.parse(await readFile(calendarSessionFile(address), 'utf-8')) as Session;
}

const addressField = (page: Page) => settings(page).getByLabel('Or add it by address:');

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

const rangeDropdown = (page: Page) => settings(page).getByLabel('Activities from:');

/** Chooses a time range, once it is saved */
async function chooseRange(page: Page, label: string) {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/calendar') && response.request().method() === 'PATCH',
  );
  await rangeDropdown(page).selectOption({ label });
  expect((await saved).ok()).toBe(true);
}

/** Lets the feed hold every mock activity, not only the last 12 months */
const showAllTime = (page: Page) => chooseRange(page, 'All time');

test.describe('the feed', () => {
  let address: string;

  test.beforeEach(async ({ page }) => {
    await createLink(page);
    address = await settings(page).getByLabel('Or add it by address:').inputValue();
  });

  test('should keep working after the browser signs out', async ({ page, context }) => {
    const browserSession = await sessionFile(context);
    await settings(page).getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect
      .poll(() =>
        access(browserSession).then(
          () => 'kept',
          () => 'gone',
        ),
      )
      .toBe('gone');
    expect((await page.request.get(address)).status()).toBe(200);
  });

  test('should list every activity by its exact ID', async ({ page }) => {
    await showAllTime(page);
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

  test('should show when a calendar app last fetched it', async ({ page }) => {
    await expect(settings(page)).toContainText('No calendar app has loaded it yet.');
    expect((await page.request.get(address)).status()).toBe(200);

    await reopenSettings(page);
    await expect(settings(page)).toContainText('Last loaded just now.');
  });

  test('should return 503 when Strava fails', async ({ page }) => {
    const { stravaAccessToken } = await calendarSession(address);
    expect(stravaAccessToken).toBeTruthy();
    await failMock(stravaAccessToken!, 503, { path: '/api/v3/athlete/activities' });
    try {
      expect((await page.request.get(address)).status()).toBe(503);
    } finally {
      await clearMockFailures({ token: stravaAccessToken });
    }
  });
});

test.describe('a link that does not work', () => {
  let address: string;

  /** Reauthorises the link, and checks that it works again at the same address */
  async function reauthorise(page: Page) {
    await logIn(page, { prompt: createButton(page) });
    await expect(settings(page)).toContainText('Your activities are available as a calendar.');
    await expect(addressField(page)).toHaveValue(address);
    expect((await page.request.get(address)).status()).toBe(200);
  }

  test('should report a refused login until reauthorised', async ({ page }) => {
    await createLink(page);
    address = await addressField(page).inputValue();
    const session = await calendarSession(address);
    await writeFile(
      calendarSessionFile(address),
      JSON.stringify({
        ...session,
        stravaRefreshToken: 'revoked',
        stravaAccessToken: undefined,
        stravaExpiry: 0,
      }),
    );

    expect((await page.request.get(address)).status()).toBe(403);
    // Known to be refused, so Strava is not asked again
    const since = new Date();
    expect((await page.request.get(address)).status()).toBe(403);
    expect(await mockRequests(since, '/oauth/token')).toHaveLength(0);

    await reopenSettings(page);
    await expect(settings(page)).toContainText('This calendar link has stopped updating');
    await reauthorise(page);
  });

  test('should report a lost session until reauthorised', async ({ page }) => {
    await createLink(page);
    address = await addressField(page).inputValue();
    await rm(calendarSessionFile(address));

    await reopenSettings(page);
    await expect(settings(page)).toContainText('This calendar link has stopped updating');
    await reauthorise(page);
  });

  test('should report missing access to activities until reauthorised', async ({ page }) => {
    await logIn(page, {
      prompt: createButton(page),
      untick: ['activity:read', 'activity:read_all'],
    });
    await expect(settings(page)).toContainText('This calendar link is not updating');
    address = await addressField(page).inputValue();
    expect((await page.request.get(address)).status()).toBe(403);

    await reauthorise(page);
  });
});

/** The IDs of the activities in the feed */
async function feedIds(page: Page, address: string) {
  const response = await page.request.get(address);
  expect(response.status()).toBe(200);
  const host = new URL(address).hostname;
  return icalEvents(await response.text()).map((event) =>
    event.get('UID')!.replace(`@${host}`, ''),
  );
}

test.describe('private activities', () => {
  const privateBox = (page: Page) =>
    settings(page).getByRole('checkbox', { name: 'Include private activities' });
  const allowLink = (page: Page) =>
    settings(page).getByRole('button', { name: 'Authorise on Strava' });

  const privateIds = async () =>
    (await mockActivities()).filter((activity) => activity.private).map(({ id_str }) => id_str);

  test('should include private activities by default', async ({ page }) => {
    await createLink(page);
    await showAllTime(page);
    await expect(privateBox(page)).toBeChecked();

    const ids = await feedIds(page, await addressField(page).inputValue());
    const hidden = await privateIds();
    expect(hidden.length).toBeGreaterThan(0);
    expect(ids).toEqual(expect.arrayContaining(hidden));
  });

  test('should leave out private activities once unticked', async ({ page }) => {
    await createLink(page);
    await showAllTime(page);
    await privateBox(page).uncheck();
    await expect(privateBox(page)).not.toBeChecked();

    const ids = await feedIds(page, await addressField(page).inputValue());
    const hidden = await privateIds();
    expect(ids.filter((id) => hidden.includes(id))).toEqual([]);
    expect(ids.length).toBe((await mockActivities()).length - hidden.length);

    await reopenSettings(page);
    await expect(privateBox(page)).not.toBeChecked();
  });

  test.describe('when Strava has not allowed them', () => {
    let address: string;

    test.beforeEach(async ({ page }) => {
      await logIn(page, { prompt: createButton(page), untick: ['activity:read_all'] });
      await expect(privateBox(page)).not.toBeChecked();
      await expect(privateBox(page)).toBeDisabled();
      await expect(settings(page)).toContainText(
        "The calendar isn't authorised to view your private activities.",
      );
      address = await addressField(page).inputValue();
    });

    test('should ask Strava again from the link, keeping the address', async ({ page }) => {
      await logIn(page, { prompt: allowLink(page) });
      await expect(privateBox(page)).toBeChecked();
      await expect(privateBox(page)).toBeEnabled();
      await expect(addressField(page)).toHaveValue(address);
      await showAllTime(page);
      expect(await feedIds(page, address)).toEqual(expect.arrayContaining(await privateIds()));
    });

    test('should stay unticked if Strava allows activities but not private ones', async ({
      page,
    }) => {
      await logIn(page, { prompt: allowLink(page), untick: ['activity:read_all'] });
      await expect(settings(page).getByRole('alert')).toMatchAriaSnapshot(
        '- alert: Strava did not allow private activities',
      );
      await expect(privateBox(page)).not.toBeChecked();
    });

    test('should stop the link if Strava no longer allows activities', async ({ page }) => {
      await logIn(page, {
        prompt: allowLink(page),
        untick: ['activity:read', 'activity:read_all'],
      });
      await expect(settings(page)).toContainText('This calendar link is not updating');
      await expect(createButton(page)).toBeVisible();
      await expect(addressField(page)).toHaveValue(address);
      expect((await page.request.get(address)).status()).toBe(403);
    });

    test('should stay unticked if the login is cancelled', async ({ page }) => {
      const consent = await openConsent(page, { prompt: allowLink(page) });
      await decide(consent, 'Cancel');
      await expect(privateBox(page)).not.toBeChecked();
      await expect(settings(page).getByRole('alert')).toBeHidden();
    });
  });
});

test.describe('time range', () => {
  /** Mock activities by ID, with when each started */
  const starts = async () =>
    new Map((await mockActivities()).map(({ id_str, start_date }) => [id_str, start_date]));

  /** Checks that the feed holds the activities of the last few months, give or take a day */
  async function expectMonths(page: Page, months: number) {
    const ids = await feedIds(page, await addressField(page).inputValue());
    const started = await starts();
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
    const day = 24 * 60 * 60 * 1000;
    const newest = [...started.values()].filter(
      (start) => Date.parse(start) > cutoff.getTime() + day,
    );
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(Date.parse(started.get(id)!)).toBeGreaterThan(cutoff.getTime() - day);
    }
    expect(ids.length).toBeGreaterThanOrEqual(newest.length);
    // The mock has older activities, which are left out
    expect(ids.length).toBeLessThan(started.size);
  }

  test.beforeEach(async ({ page }) => {
    await createLink(page);
  });

  test('should default to the last 12 months', async ({ page }) => {
    await expect(rangeDropdown(page)).toHaveValue('12-months');
    await expect(settings(page)).toContainText(
      'Older activities disappear from the calendar after the time limit.',
    );
    await expectMonths(page, 12);
  });

  test('should change to the last 3 months, and keep the choice', async ({ page }) => {
    await chooseRange(page, 'Last 3 months');
    await expectMonths(page, 3);

    await reopenSettings(page);
    await expect(rangeDropdown(page)).toHaveValue('3-months');
  });

  test('should include every activity for all time', async ({ page }) => {
    await showAllTime(page);
    const ids = await feedIds(page, await addressField(page).inputValue());
    expect(ids.length).toBe((await mockActivities()).length);
  });

  test('should show an error and keep the range when saving fails', async ({ page }) => {
    await page.route('/api/calendar', (route) =>
      route.request().method() === 'PATCH' ? route.fulfill({ status: 500 }) : route.fallback(),
    );
    await rangeDropdown(page).selectOption({ label: 'Last 3 months' });
    await expect(settings(page).getByRole('alert')).toMatchAriaSnapshot(
      '- alert: Cannot change the calendar, please try again later',
    );
    await expect(rangeDropdown(page)).toHaveValue('12-months');
  });
});
