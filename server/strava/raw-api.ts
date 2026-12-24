import {
  SESSIONS_DIR,
  STRAVA_BASE_URL,
  STRAVA_BROWSER_BASE_URL,
  STRAVA_CLIENT_ID as stravaClientId,
  STRAVA_CLIENT_SECRET as stravaClientSecret,
} from '@strava-heatmapper/shared/config/dotenv';
import {
  type CalendarProblem,
  type CalendarRange,
  type CalendarStatus,
  type Permissions,
  type UserCache,
} from '@strava-heatmapper/shared/interfaces';
import { readFile } from 'fs/promises';
import fetch, { AbortError, type Response } from 'node-fetch';
import { join } from 'path';
import { v4 as uuid, validate as validateUUID } from 'uuid';

import LoginError, { CannotLogin, InvalidLogin, NeedsLogin, WrongAthlete } from '../login-error';
import { deleteFile, updateFile } from './file';
import { type SummaryAthlete } from './model';
import { addCallback, LoginTimeout } from './token';

const sessionCacheFile = (token: string) => join(SESSIONS_DIR, `${token}.json`);
const userCacheFile = (userId: string) => join(SESSIONS_DIR, `user-${userId}.json`);

/** How long before its expiry an access token is replaced, so that one sent can't expire on the way */
const EXPIRY_MARGIN = 5 * 60;

/** The refresh under way for each session, which every request finding its token expired waits on */
const refreshes = new Map<string, Promise<string>>();

/** How long Strava has to answer for tokens, as no one request's closing gives up on them */
const TOKEN_TIMEOUT = 30_000;

/** Waits for a promise, unless the signal aborts first */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new AbortError('Request aborted'));
    // An aborted signal never fires its abort event again
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export enum SessionType {
  DEFAULT = 'DEFAULT',
  CALENDAR = 'CALENDAR',
}

interface Cache {
  stravaRefreshToken: string;
  stravaAthlete: string;
  stravaAccessToken?: string;
  stravaExpiry?: number;
  stravaScope?: string[];
  sessionType?: SessionType;
  /** For a calendar: when a calendar app last fetched it */
  calendarLastChecked?: string;
  /** For a calendar: why Strava last refused it, until it logs in again */
  calendarProblem?: CalendarProblem;
  /** For a calendar: whether its owner wants private activities in it, unless false */
  calendarIncludePrivate?: boolean;
  /** For a calendar: how far back its activities go, if not the default */
  calendarRange?: CalendarRange;
}

/** How far back a calendar's activities go, unless its owner chooses otherwise */
const DEFAULT_CALENDAR_RANGE: CalendarRange = '12-months';

/** A calendar's options, as its owner may change them */
export interface CalendarOptions {
  includePrivate: boolean;
  range: CalendarRange;
}

/** Whether a login's scopes let it see activities */
const allowsActivities = (scope: string[]) => scope.includes('activity:read') || scope.includes('activity:read_all');

/** What a login's scopes let it see. Sessions from before scopes were kept are taken to allow what they asked for. */
const permissionsOf = (scope: string[] | undefined): Permissions => ({
  activities: !scope || allowsActivities(scope),
  privateActivities: !scope || scope.includes('activity:read_all'),
  privateRoutes: !scope || scope.includes('read_all'),
});

/** Whether Strava refused a refresh token, rather than failing to answer or refusing this app */
export const isRefusedRefresh = (e: unknown) =>
  // Not a 400/401 alone: Strava also answers 401 when this app's own credentials are wrong
  e instanceof StravaError && e.errors.some((error) => error.resource === 'RefreshToken');

/** A reply from Strava that is not a success */
export class StravaError extends Error {
  name = 'StravaError';

  constructor(
    readonly status: number,
    message: string,
    /** What Strava says was wrong, e.g. `{ resource: 'RefreshToken', field: 'refresh_token', code: 'invalid' }` */
    readonly errors: { resource?: string; field?: string; code?: string }[] = [],
  ) {
    super(message);
  }

  static async from(res: Response): Promise<StravaError> {
    let message = res.statusText;
    let errors: StravaError['errors'] = [];
    try {
      const body = (await res.json()) as { message?: string; errors?: StravaError['errors'] };
      message = body.message ?? message;
      errors = body.errors ?? errors;
    } catch {
      // Not JSON, so keep the status text
    }
    return new StravaError(res.status, `Strava replied ${res.status}: ${message}`, errors);
  }
}

export default class RawStravaApi {
  private readonly token: string;

  constructor(
    private readonly domain: string,
    requestToken: string | undefined,
    private readonly loginCallback: ((token: string, url: string) => Promise<boolean>) | null,
    private readonly abortSignal?: AbortSignal,
    private readonly sessionType = SessionType.DEFAULT,
    /** For a calendar's login: the athlete whose calendar it is, as only they may sign in */
    private readonly calendarAthlete?: string,
  ) {
    this.token = requestToken && validateUUID(requestToken) ? requestToken : uuid();
  }

  private async loadCache(): Promise<Cache> {
    let cache: Cache;
    try {
      cache = JSON.parse(await readFile(sessionCacheFile(this.token), 'utf-8'));
    } catch (e) {
      throw new NeedsLogin('Could not load from cache', { cause: e });
    }
    if (this.sessionType !== (cache.sessionType ?? SessionType.DEFAULT)) {
      throw new InvalidLogin('Token not valid');
    }
    if (!cache.stravaAthlete || !cache.stravaRefreshToken) {
      throw new NeedsLogin('Loaded from cache, but athlete or refresh token is missing');
    }
    const currentEpochSeconds = Date.now() / 1e3;
    if (cache.stravaExpiry && cache.stravaExpiry < currentEpochSeconds + EXPIRY_MARGIN) {
      delete cache.stravaAccessToken;
    }
    return cache;
  }

  /**
   * Updates cached strava authentication tokens if necessary
   */
  private async getStravaToken(): Promise<string>;
  private async getStravaToken(scope: string, authCode: string): Promise<string>;
  private async getStravaToken(scope?: string, authCode?: string): Promise<string> {
    if (authCode) return await this.fetchTokens({ grant_type: 'authorization_code', code: authCode }, scope);

    const cache = await this.loadCache();
    if (cache.stravaAccessToken) return cache.stravaAccessToken;

    return await untilAborted(this.sharedRefresh(cache.stravaRefreshToken), this.abortSignal);
  }

  /** The session's refresh under way, or a new one that later requests will wait on in turn */
  private sharedRefresh(refreshToken: string): Promise<string> {
    let refresh = refreshes.get(this.token);
    if (!refresh) {
      refresh = this.fetchTokens({ refresh_token: refreshToken }).finally(() => refreshes.delete(this.token));
      refreshes.set(this.token, refresh);
    }
    return refresh;
  }

  /**
   * Gets new tokens and saves them to the session. A code serves every request waiting on its login,
   * and a refresh every request on the session, so neither is given up with this request.
   */
  private async fetchTokens(
    params: { refresh_token: string } | { code: string; grant_type: string },
    scope?: string,
  ): Promise<string> {
    const res = await fetch(`${STRAVA_BASE_URL}/oauth/token`, {
      method: 'post',
      body: JSON.stringify({
        grant_type: 'refresh_token',
        client_id: stravaClientId,
        client_secret: stravaClientSecret,
        ...params,
      }),
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TOKEN_TIMEOUT),
    });
    if (!res.ok) throw await StravaError.from(res);
    const data = (await res.json()) as {
      expires_at: number;
      refresh_token: string;
      access_token: string;
      athlete?: SummaryAthlete;
    };

    const athlete = data.athlete;
    if (athlete && this.sessionType === SessionType.CALENDAR) {
      await this.saveCalendarLogin(athlete, data, scope);
      return data.access_token;
    }
    let previousAthlete: string | undefined;

    await Promise.all([
      updateFile<Partial<Cache> & Pick<Cache, 'stravaAthlete'>>(
        sessionCacheFile(this.token),
        () => {
          if (!athlete) throw new Error('Did not receive Athlete ID on first login');
          return { stravaAthlete: athlete.id_str };
        },
        (oldCache): Cache => {
          if (athlete && oldCache.stravaAthlete !== athlete.id_str) previousAthlete = oldCache.stravaAthlete;
          return {
            ...oldCache,
            ...(athlete && { stravaAthlete: athlete.id_str }),
            stravaScope: scope ? scope.split(',') : oldCache.stravaScope,
            stravaAccessToken: data.access_token,
            stravaRefreshToken: data.refresh_token,
            stravaExpiry: data.expires_at,
          };
        },
      ),
      athlete &&
        updateFile<Partial<UserCache>, UserCache>(userCacheFile(athlete.id_str), {}, (oldUser) =>
          this.athleteToUser(athlete, oldUser),
        ),
    ]);
    // Signed in as someone else: the session moves to their record
    if (previousAthlete !== undefined) await this.leaveUser(previousAthlete);

    return data.access_token;
  }

  /**
   * Saves a calendar's own login and makes it the athlete's calendar, unless another login has
   * filled that slot since, which then serves in its place
   */
  private async saveCalendarLogin(
    athlete: SummaryAthlete,
    data: { access_token: string; refresh_token: string; expires_at: number },
    scope: string | undefined,
  ) {
    if (athlete.id_str !== this.calendarAthlete) {
      throw new WrongAthlete('Signed in to Strava as another athlete');
    }
    const cache: Cache = {
      stravaAthlete: athlete.id_str,
      stravaScope: scope?.split(','),
      stravaAccessToken: data.access_token,
      stravaRefreshToken: data.refresh_token,
      stravaExpiry: data.expires_at,
      sessionType: SessionType.CALENDAR,
    };
    // A calendar logging in again drops the problem it logged in again for
    await updateFile<Cache>(sessionCacheFile(this.token), cache, (old) => ({
      ...cache,
      calendarLastChecked: old.calendarLastChecked,
      calendarIncludePrivate: old.calendarIncludePrivate,
      calendarRange: old.calendarRange,
    }));
    let claimed = false;
    await updateFile<Partial<UserCache>>(userCacheFile(athlete.id_str), undefined, (user) => {
      if (user.calendarSession === this.token) claimed = true;
      if (user.calendarSession) return user;
      claimed = true;
      return { ...user, calendarSession: this.token };
    });
    if (!claimed) await deleteFile(sessionCacheFile(this.token));
  }

  /** Takes this session out of an athlete's record, deleting the record once nothing is left in it */
  private async leaveUser(athlete: string) {
    await updateFile<Partial<UserCache>>(userCacheFile(athlete), undefined, (user) => {
      user.sessions = user.sessions?.filter((value) => value !== this.token) ?? [];
      // null => delete the file
      return user.sessions.length > 0 || user.calendarSession ? user : null;
    });
  }

  async getUserId(): Promise<string> {
    let cache: Cache;
    try {
      cache = await this.loadCache();
    } catch (e) {
      if (e instanceof InvalidLogin) throw e;
      await this.getAccessTokenFromBrowser();
      cache = await this.loadCache();
    }
    return cache.stravaAthlete;
  }

  async getUserCache(): Promise<UserCache> {
    const userId = await this.getUserId();
    try {
      const jsonStr = await readFile(userCacheFile(userId), 'utf-8');
      const user = JSON.parse(jsonStr) as UserCache;
      // if the ID is missing, we refetch the data,
      // because the existing cache file comes from a manual migration script
      // and it does not include the username
      if (user.id) return user;
      else {
        // ID is missing, fallthrough to after the try-catch
      }
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
        // Cache is missing, fallthrough to after the try-catch
      } else throw err;
    }

    const athlete = await this.get<SummaryAthlete>('/athlete');
    return await updateFile<Partial<UserCache>, UserCache>(userCacheFile(athlete.id_str), {}, (oldUser) =>
      this.athleteToUser(athlete, oldUser),
    );
  }

  private athleteToUser(athlete: SummaryAthlete, oldUser: Partial<UserCache>): UserCache {
    return {
      ...oldUser,
      id: athlete.id_str,
      firstName: athlete.firstname,
      lastName: athlete.lastname,
      image62: athlete.profile_medium,
      image124: athlete.profile,
      sessions: Array.from(new Set<string>(oldUser.sessions).add(this.token)),
    };
  }

  async hasToken(): Promise<boolean> {
    try {
      await this.loadCache();
      return true;
    } catch (e) {
      return false;
    }
  }

  private async rawStravaAPI(endpoint: string, query: Record<string, string | number | undefined> = {}) {
    const API_BASE = `${STRAVA_BASE_URL}/api/v3`;
    const queryString = (Object.entries(query).filter(([, value]) => value) as [string, string | number][])
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const API = `${API_BASE}${endpoint}?${queryString}`;

    const data = await fetch(API, {
      headers: { Authorization: `Bearer ${await this.getStravaToken()}` },
      signal: this.abortSignal,
    });
    return data;
  }

  /** What this session's Strava login lets it see */
  async permissions(): Promise<Permissions> {
    return permissionsOf((await this.loadCache()).stravaScope);
  }

  /**
   * Asks the browser to log in with Strava, on its consent page even if Strava would skip it when
   * `consent` is set. Unless `fresh`, a failed login is waited on again, as the app's login prompt
   * keeps its address; a `fresh` one comes from a window opened for each attempt.
   */
  async getAccessTokenFromBrowser({ consent = false, fresh = false } = {}): Promise<void> {
    if (!this.loginCallback) throw new CannotLogin('requestLogin is null');
    const awaitLogin = () =>
      addCallback(this.token, { signal: this.abortSignal }, (oauthResponse) => {
        return this.getStravaToken(oauthResponse.scope, oauthResponse.code);
      });
    let login = awaitLogin();

    const redirectUrl = `${this.domain}/api/token`;
    // A calendar shows only activities, so its login does not ask for routes (read_all)
    const scope = [
      this.sessionType === SessionType.CALENDAR ? 'read' : 'read_all',
      'activity:read',
      'activity:read_all',
    ].join(',');
    const continueAfterLogin = await this.loginCallback(
      this.token,
      `${STRAVA_BROWSER_BASE_URL}/oauth/authorize?client_id=${stravaClientId}&response_type=code&redirect_uri=${redirectUrl}&state=${this.token}&approval_prompt=${consent ? 'force' : 'auto'}&scope=${scope}`,
    );

    for (;;) {
      try {
        await login;
        break;
      } catch (e) {
        // A closed request cannot log in, and retrying would only wait on it again
        if (this.abortSignal?.aborted) throw e;
        if (continueAfterLogin) {
          await this.getAccessTokenFromBrowser({ consent, fresh });
          return;
        }
        if (e instanceof LoginTimeout || fresh) return;
        login = awaitLogin();
      }
    }

    // If we do not continue after login, return a never-resolving promise.
    // This prevents the subsequent request from completing.
    if (!continueAfterLogin) await new Promise(() => undefined);
  }

  /** Asks Strava for new tokens even when the cached access token is still good */
  private async refreshTokens(): Promise<string> {
    const { stravaRefreshToken } = await this.loadCache();
    return await this.sharedRefresh(stravaRefreshToken);
  }

  /**
   * Whether Strava confirms it has withdrawn this app's access for an athlete, by refreshing one of
   * their sessions: a webhook event alone can be forged. Throws if Strava cannot be asked.
   */
  static async isDeauthorised(domain: string, athlete: string): Promise<boolean> {
    let user: UserCache;
    try {
      user = JSON.parse(await readFile(userCacheFile(athlete), 'utf-8'));
    } catch {
      return false;
    }

    const sessions: [string, SessionType][] = user.sessions.map((token) => [token, SessionType.DEFAULT]);
    if (user.calendarSession) sessions.push([user.calendarSession, SessionType.CALENDAR]);

    // Any session that still refreshes means access remains. With none left to ask, there are no
    // credentials to protect, so the record goes.
    for (const [token, sessionType] of sessions) {
      try {
        await new RawStravaApi(domain, token, null, undefined, sessionType).refreshTokens();
        return false;
      } catch (e) {
        // A session whose file is gone cannot be asked about, but another may
        if (!isRefusedRefresh(e) && !(e instanceof LoginError)) throw e;
      }
    }
    return true;
  }

  async logoutGlobal(athlete?: string) {
    try {
      const atheleteId = athlete || (await this.loadCache()).stravaAthlete;
      const user = await deleteFile<UserCache>(userCacheFile(atheleteId), true);
      const sessions = new Set(user?.sessions).add(this.token);
      if (user?.calendarSession) sessions.add(user.calendarSession);

      // Delete all sessions belonging to this user, including the current session
      await Promise.all(Array.from(sessions, (session) => deleteFile(sessionCacheFile(session))));
    } catch (e) {
      if (e instanceof LoginError) return;
      else throw e;
    }
  }

  async logout() {
    try {
      const cache = await this.loadCache();
      await this.leaveUser(cache.stravaAthlete);
      await deleteFile(sessionCacheFile(this.token));
    } catch (e) {
      if (e instanceof LoginError) return;
      else throw e;
    }
  }

  /**
   * Replace any word in curly braces in the URL with the appropriate value.
   * @param endpoint The URL to interpolate in.
   */
  private async interpolateEndpoint(endpoint: string) {
    const regex = /\{\s*(\w+)\s*\}/g;
    if (!regex.test(endpoint)) return endpoint;
    const cache = await this.loadCache();
    return endpoint.replace(regex, (_, key) => {
      const replacements = {
        athlete: cache.stravaAthlete,
      };
      if (key in replacements) return replacements[key];
      throw new Error(`Unknown interpolation ${JSON.stringify(key)}`);
    });
  }

  private async retryStravaAPI(
    endpoint: string,
    query: Record<string, string | number | undefined> = {},
  ): Promise<Response> {
    await this.getAccessTokenFromBrowser();
    return await this.rawStravaAPI(await this.interpolateEndpoint(endpoint), query);
  }

  async get<T>(endpoint: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    let data: Response;
    try {
      data = await this.rawStravaAPI(await this.interpolateEndpoint(endpoint), query);
      // Without a way to log in, as for a calendar, Strava's refusal is the answer
      if (data.status === 401 && this.loginCallback) {
        data = await this.retryStravaAPI(endpoint, query);
      }
    } catch (e) {
      // A refresh Strava refuses needs a login, as a missing session does
      const refused = e instanceof StravaError && (e.status === 400 || e.status === 401);
      if ((e instanceof NeedsLogin || refused) && this.loginCallback) {
        data = await this.retryStravaAPI(endpoint, query);
      } else throw e;
    }
    if (!data.ok) throw await StravaError.from(data);
    const json = await data.json();

    return json as T;
  }

  async getCalendar(): Promise<string | undefined> {
    try {
      const { stravaAthlete } = await this.loadCache();
      const user: UserCache = JSON.parse(await readFile(userCacheFile(stravaAthlete), 'utf-8'));
      return user.calendarSession;
    } catch {
      return undefined;
    }
  }

  /**
   * Gives this browser session's athlete a calendar session, or returns the one they have. A new
   * one logs in to Strava on its own, through this request, so that it never shares this session's
   * tokens: this asks for that login and, as a login does, never returns. One that has stopped
   * working, or whose owner asks to, logs in again in the same way, keeping its address.
   */
  async createCalendar(again = false): Promise<string> {
    if (this.sessionType !== SessionType.DEFAULT) throw new InvalidLogin('Only a browser can create a calendar');
    const { stravaAthlete } = await this.loadCache();
    const existing = await this.getCalendar();
    if (existing && !again && !(await RawStravaApi.calendarStatus(existing)).problem) return existing;

    const calendar = new RawStravaApi(
      this.domain,
      existing,
      this.loginCallback,
      this.abortSignal,
      SessionType.CALENDAR,
      stravaAthlete,
    );
    // Asked for again, Strava shows its consent page even to an app it knows, so that more can be allowed
    await calendar.getAccessTokenFromBrowser({ consent: again, fresh: true });
    // Reached only once the login has failed, after its request was answered
    throw new CannotLogin('The calendar could not log in');
  }

  /**
   * How a calendar session is faring, from its file alone: one whose file or refresh token has
   * gone has stopped, and one whose login does not allow activities is not allowed
   */
  static async calendarStatus(calendarSession: string): Promise<CalendarStatus> {
    let cache: Partial<Cache>;
    try {
      cache = JSON.parse(await readFile(sessionCacheFile(calendarSession), 'utf-8'));
    } catch {
      return { problem: 'stopped', privateAllowed: false, includePrivate: true, range: DEFAULT_CALENDAR_RANGE };
    }
    const problem =
      cache.calendarProblem ??
      (!cache.stravaRefreshToken
        ? 'stopped'
        : cache.stravaScope && !allowsActivities(cache.stravaScope)
          ? 'not-allowed'
          : undefined);
    return {
      problem,
      lastChecked: cache.calendarLastChecked,
      // Sessions from before scopes were kept are taken to allow what they asked for
      privateAllowed: !cache.stravaScope || cache.stravaScope.includes('activity:read_all'),
      includePrivate: cache.calendarIncludePrivate !== false,
      range: cache.calendarRange ?? DEFAULT_CALENDAR_RANGE,
    };
  }

  /** What a calendar's feed needs to know before asking Strava: why Strava last refused it, and its options */
  async calendarOptions(): Promise<CalendarOptions & { problem?: CalendarProblem }> {
    const cache = await this.loadCache();
    return {
      problem: cache.calendarProblem,
      includePrivate: cache.calendarIncludePrivate !== false,
      range: cache.calendarRange ?? DEFAULT_CALENDAR_RANGE,
    };
  }

  /** Changes some of the options of this browser session's athlete's calendar */
  async setCalendarOptions(options: Partial<CalendarOptions>): Promise<void> {
    if (this.sessionType !== SessionType.DEFAULT) throw new InvalidLogin('Only a browser can change a calendar');
    const calendar = await this.getCalendar();
    if (!calendar) throw new NoCalendar('There is no calendar');
    const updated = await updateFile<Cache>(sessionCacheFile(calendar), undefined, (cache) => ({
      ...cache,
      ...(options.includePrivate !== undefined && { calendarIncludePrivate: options.includePrivate }),
      ...(options.range !== undefined && { calendarRange: options.range }),
    }));
    if (!updated) throw new NoCalendar('The calendar has no session');
  }

  /**
   * Notes how a calendar app's fetch went: when it worked, or why Strava refused it, if it did.
   * Returns the problem noted, if any.
   */
  async recordCalendarFetch(error?: unknown): Promise<CalendarProblem | undefined> {
    const problem = error === undefined ? undefined : calendarProblemOf(error);
    if (error !== undefined && !problem) return undefined;
    await updateFile<Cache>(sessionCacheFile(this.token), undefined, (cache) =>
      problem ? { ...cache, calendarProblem: problem } : { ...cache, calendarLastChecked: new Date().toISOString() },
    );
    return problem;
  }

  /** Deletes the athlete's calendar session, if they have one */
  async deleteCalendar(): Promise<void> {
    if (this.sessionType !== SessionType.DEFAULT) throw new InvalidLogin('Only a browser can delete a calendar');
    const cache = await this.loadCache();
    let calendarToken: string | undefined;
    await updateFile<Partial<UserCache>>(userCacheFile(cache.stravaAthlete), undefined, (user) => {
      calendarToken = user.calendarSession;
      delete user.calendarSession;
      return user;
    });
    if (calendarToken) await deleteFile(sessionCacheFile(calendarToken));
  }
}

/** Why Strava's refusal means a calendar has stopped working for good, if it does */
function calendarProblemOf(e: unknown): CalendarProblem | undefined {
  if (isRefusedRefresh(e)) return 'stopped';
  if (!(e instanceof StravaError) || (e.status !== 401 && e.status !== 403)) return undefined;
  return e.errors.some((error) => error.field === 'activity:read_permission') ? 'not-allowed' : 'stopped';
}

/** A request about a calendar that the athlete does not have */
export class NoCalendar extends Error {
  name = 'NoCalendar';
}
