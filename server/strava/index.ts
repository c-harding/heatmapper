import {
  type CalendarProblem,
  type CalendarUrls,
  userCacheToUserInfo,
  type UserInfo,
} from '@strava-heatmapper/shared/interfaces';

import { type DetailedGear, type SummaryActivity, type SummaryRoute } from './model';
import RawStravaApi, { type CalendarOptions, type SessionType } from './raw-api';

export class Strava {
  private rawApi: RawStravaApi;

  constructor(
    private readonly domain: string,
    requestToken: string | undefined,
    loginCallback: ((token: string, url: string) => Promise<boolean>) | null,
    abortSignal?: AbortSignal,
    sessionType?: SessionType,
  ) {
    this.rawApi = new RawStravaApi(domain, requestToken, loginCallback, abortSignal, sessionType);
  }

  private async getActivitiesPage(
    i: number,
    pageSize: number,
    start?: number,
    end?: number,
  ): Promise<SummaryActivity[]> {
    return this.rawApi.get('/athlete/activities', {
      per_page: pageSize,
      page: i,
      before: end === undefined ? undefined : Math.floor(end),
      after: start === undefined ? undefined : Math.floor(start),
    });
  }

  async getGearById(id: string): Promise<DetailedGear> {
    return await this.rawApi.get(`/gear/${id}`);
  }

  async getUserInfo(): Promise<UserInfo> {
    const user = await this.rawApi.getUserCache();
    return {
      ...userCacheToUserInfo(user),
      permissions: await this.rawApi.permissions(),
      calendarUrls: this.calendarUrlsFor(user.calendarSession),
      calendarStatus: user.calendarSession ? await RawStravaApi.calendarStatus(user.calendarSession) : undefined,
    };
  }

  async getUserId(): Promise<string> {
    return this.rawApi.getUserId();
  }

  /**
   * Fetches your data from the Strava API
   *
   * @param inFlight How many pages to ask for at once. Up to this many, less one, are wasted past
   *   the end, which isn't known until a page comes back short.
   */
  async *getStravaActivitiesPages(
    start?: number,
    end?: number,
    inFlight = 1,
  ): AsyncGenerator<SummaryActivity[], void, undefined> {
    const pageSize = 200;
    const pages: Promise<SummaryActivity[]>[] = [];
    const request = () => {
      const page = this.getActivitiesPage(pages.length + 1, pageSize, start, end);
      // One still running after the loop has stopped would otherwise fail unhandled
      page.catch(() => undefined);
      pages.push(page);
    };
    for (let i = 0; i < inFlight; i++) request();

    for (let i = 0; ; i++) {
      const page = await pages[i];
      if (page.length) yield page;
      if (page.length < pageSize) break;
      request();
    }
  }

  /**
   * Fetches your data from the Strava API
   */
  async *getStravaActivities(
    start?: number,
    end?: number,
    inFlight?: number,
  ): AsyncGenerator<SummaryActivity, void, undefined> {
    for await (const page of this.getStravaActivitiesPages(start, end, inFlight)) {
      yield* page;
    }
  }

  private async getRoutesPage(i: number, pageSize: number): Promise<SummaryRoute[]> {
    return this.rawApi.get('/athletes/{athlete}/routes', {
      per_page: pageSize,
      page: i,
    });
  }

  /**
   * Fetches your data from the Strava API
   */
  public async *getStravaRoutesPages(): AsyncGenerator<SummaryRoute[], void, undefined> {
    const pageSize = 200;
    let i = 1;
    while (true) {
      const page = await this.getRoutesPage(i, pageSize);
      console.log('route page', i, 'has length', page.length);
      if (page.length) yield page;
      if (page.length < pageSize) break;
      i += 1;
    }
  }

  /**
   * Fetches your data from the Strava API
   */
  async *getStravaRoutes(): AsyncGenerator<unknown, void, undefined> {
    for await (const page of this.getStravaRoutesPages()) {
      yield* page;
    }
  }

  async getActivity(id: number | string): Promise<SummaryActivity> {
    return await this.rawApi.get(`/activities/${id}`);
  }

  static isDeauthorised(domain: string, athlete: string): Promise<boolean> {
    return RawStravaApi.isDeauthorised(domain, athlete);
  }

  calendarOptions(): Promise<CalendarOptions & { problem?: CalendarProblem }> {
    return this.rawApi.calendarOptions();
  }

  setCalendarOptions(options: Partial<CalendarOptions>): Promise<void> {
    return this.rawApi.setCalendarOptions(options);
  }

  recordCalendarFetch(error?: unknown): Promise<CalendarProblem | undefined> {
    return this.rawApi.recordCalendarFetch(error);
  }

  hasToken(): Promise<boolean> {
    return this.rawApi.hasToken();
  }

  private calendarUrlsFor(calendarSession: string | undefined): CalendarUrls | undefined {
    if (!calendarSession) return undefined;
    const https = `${this.domain}/calendar/${calendarSession}.ics`;
    return { https, webcal: https.replace(/^\w+(?=:\/\/)/, 'webcal') };
  }

  /** Asks the browser to log in with Strava, keeping this session */
  logIn(): Promise<void> {
    return this.rawApi.getAccessTokenFromBrowser();
  }

  /** Asks Strava again for this session's permissions, on its consent page, keeping the session */
  authorise(): Promise<void> {
    return this.rawApi.getAccessTokenFromBrowser({ consent: true, fresh: true });
  }

  createCalendar(again = false): Promise<string> {
    return this.rawApi.createCalendar(again);
  }

  deleteCalendar(): Promise<void> {
    return this.rawApi.deleteCalendar();
  }

  async logout(global?: boolean);
  async logout(global: true, athlete: string);
  async logout(global = false, athlete?: string) {
    if (global) {
      await this.rawApi.logoutGlobal(athlete);
    } else {
      await this.rawApi.logout();
    }
  }
}
