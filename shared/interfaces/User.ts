interface BaseUser {
  id: string;
  firstName: string;
  lastName: string;
  image62?: string;
  image124?: string;
}

/** A calendar feed's address, for subscribing (webcal) and for adding by address (https) */
export interface CalendarUrls {
  https: string;
  webcal: string;
}

/** Why a calendar link has stopped updating: Strava does not allow its activities, or its login has gone */
export type CalendarProblem = 'not-allowed' | 'stopped';

/** How far back a calendar's activities go */
export type CalendarRange = '3-months' | '12-months' | 'all';

export const calendarRanges: readonly CalendarRange[] = ['3-months', '12-months', 'all'];

/** How a calendar link is faring */
export interface CalendarStatus {
  problem?: CalendarProblem;
  /** When a calendar app last fetched it, as an ISO time */
  lastChecked?: string;
  /** Whether its login lets Strava send private activities */
  privateAllowed: boolean;
  /** Whether its owner wants private activities in it, which only matters if they are allowed */
  includePrivate: boolean;
  range: CalendarRange;
}

/** What the browser's Strava login lets the app see */
export interface Permissions {
  activities: boolean;
  privateActivities: boolean;
  privateRoutes: boolean;
}

export default interface UserInfo extends BaseUser {
  sessionCount: number;
  permissions: Permissions;
  calendarUrls?: CalendarUrls;
  calendarStatus?: CalendarStatus;
}

export interface UserCache extends BaseUser {
  sessions: string[];
  calendarSession?: string;
}

export function userCacheToUserInfo(user: UserCache): UserInfo {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    image62: user.image62,
    image124: user.image124,
    sessionCount: user.sessions.length + (user.calendarSession ? 1 : 0),
    // Filled in from the session asking, as the record is the athlete's
    permissions: { activities: true, privateActivities: true, privateRoutes: true },
  };
}
