import {
  type CalendarRange,
  LOGIN_FAILURE_SHOWN,
  type LoginFailedMessage,
  type LoginFailure,
} from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';

import { TooltipError } from '@/components/tooltip/TooltipError';

import { openLoginWindow } from './ContinueLoginStore';
import { useUserStore } from './UserStore';

/** What to tell of each way the calendar's login can fail, unless it needs no telling */
const failureMessages: Record<LoginFailure, string | undefined> = {
  cancelled: undefined,
  busy: 'Strava is busy, please try again in a few minutes',
  unreachable: 'Cannot reach Strava, please try again later',
  'wrong-athlete': 'Signed in to Strava as someone else, please try again as yourself',
  'signed-out': 'You are no longer signed in, please sign in again',
  failed: 'Cannot create the link, please try again',
};

const isLoginFailure = (data: unknown): data is LoginFailedMessage =>
  typeof data === 'object' &&
  data !== null &&
  (data as Partial<LoginFailedMessage>).type === 'heatmapper:login-failed';

export const useCalendarStore = defineStore('calendar', () => {
  const userStore = useUserStore();

  /** Hears the login window say how it went */
  let listener: ((e: MessageEvent<unknown>) => void) | undefined;

  /**
   * Opens the calendar's login window, which creates the link by logging in to Strava on the
   * calendar's behalf, and shows the link once the window reports it done. Must be called in a
   * click, for the browser to allow the window. Resolves to whether it logged in, and rejects if the
   * window reports a failure worth telling. With `again`, a working calendar logs in again too.
   */
  function connect({ again = false } = {}): Promise<boolean> {
    const popup = openLoginWindow(`/api/calendar/connect${again ? '?again' : ''}`);
    if (!popup) {
      throw new TooltipError('Cannot open the Strava login, please allow pop-ups for this site', {
        timeout: 0,
      });
    }
    if (listener) window.removeEventListener('message', listener);
    return new Promise((resolve, reject) => {
      listener = (e) => {
        if (e.source !== popup || e.origin !== window.location.origin) return;
        const failure = isLoginFailure(e.data) ? e.data.reason : undefined;
        if (e.data !== 'heatmapper:logged-in' && !failure) return;
        window.removeEventListener('message', listener!);
        listener = undefined;
        if (failure) {
          // The window stays open, showing what went wrong, until told it has been shown here
          popup.postMessage(LOGIN_FAILURE_SHOWN, window.location.origin);
          // Without a session, asking for the user brings up the login prompt
          if (failure === 'signed-out') void userStore.getUser();
          const message = failureMessages[failure];
          if (message) reject(new TooltipError(message, { timeout: 0 }));
          else resolve(false);
        } else {
          resolve(userStore.getUser().then(() => true));
        }
      };
      window.addEventListener('message', listener);
    });
  }

  /** Changes some of the calendar's options */
  async function setOptions(options: {
    includePrivate?: boolean;
    range?: CalendarRange;
  }): Promise<void> {
    let response: Response;
    try {
      response = await fetch('/api/calendar', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
    } catch (cause) {
      throw new TooltipError('Cannot reach Heatmapper, please check your connection', {
        timeout: 0,
        cause,
      });
    }
    if (!response.ok) {
      throw new TooltipError('Cannot change the calendar, please try again later', { timeout: 0 });
    }
    await userStore.getUser();
  }

  /** Deletes the calendar link, so that calendars subscribed to it stop updating */
  async function deleteCalendar(): Promise<void> {
    let response: Response;
    try {
      response = await fetch('/api/calendar', { method: 'DELETE' });
    } catch (cause) {
      throw new TooltipError('Cannot reach Heatmapper, please check your connection', {
        timeout: 0,
        cause,
      });
    }
    // Without a session there is no calendar either, and fetching the user asks for a login
    if (!response.ok && response.status !== 401) {
      throw new TooltipError('Cannot delete the link, please try again later', { timeout: 0 });
    }
    await userStore.getUser();
  }

  return {
    connect,
    setOptions,
    deleteCalendar,
  };
});
