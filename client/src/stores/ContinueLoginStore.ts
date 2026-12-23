import {
  LOGIN_FAILURE_SHOWN,
  type LoginFailedMessage,
  type LoginFailure,
} from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ContinueLogin = (keepSignedIn: boolean) => void;

/** What asked for a login: each can only prove its own login has gone through */
export type LoginOrigin = 'user' | 'socket';

/** Opens the window that logins go through, as only a click may */
export function openLoginWindow(url: string): Window | null {
  return window.open(url, 'menubar=false,toolbar=false,width=300, height=300');
}

/** Whether a login window's message says it failed */
export const isLoginFailure = (data: unknown): data is LoginFailedMessage =>
  typeof data === 'object' &&
  data !== null &&
  (data as Partial<LoginFailedMessage>).type === 'heatmapper:login-failed';

/** What to tell of each way a browser's login can fail, unless it needs no telling */
const failureMessages: Record<LoginFailure, string | undefined> = {
  cancelled: undefined,
  busy: 'Strava is busy, please try again in a few minutes',
  unreachable: 'Cannot reach Strava, please try again later',
  'wrong-athlete': 'Cannot log in, please try again',
  'signed-out': 'Cannot log in, please try again',
  failed: 'Cannot log in, please try again',
};

/** Why the login prompt's last attempt failed, as a new object each time */
export interface PromptFailure {
  message: string;
}

/** The token in the login cookie, if there is one */
export function cookieToken(): string | undefined {
  return /(?:^|;\s*)token=([^;]+)/.exec(document.cookie)?.[1];
}

interface Wait {
  origin: LoginOrigin;
  resolve: (token: string) => void;
}

export const useContinueLoginStore = defineStore('continueLogin', () => {
  const continueLogin = ref<ContinueLogin>();

  /** The token that the login prompt is for */
  let promptToken: string | undefined;

  /** Whether the login prompt renews the session in the cookie, rather than starting one */
  const reconnecting = ref(false);

  /** Why the login prompt's last attempt failed, for it to show */
  const failure = ref<PromptFailure>();

  /** The window each token's login last opened */
  const popups = new Map<string, Window>();

  const waiting = new Map<string, Wait[]>();
  const messageHandlers = new Map<string, (e: MessageEvent<string>) => void>();

  /**
   * Finish the waits for a token's login. Without an origin, the login itself was seen to
   * complete, which finishes every wait.
   */
  function loggedIn(token: string, origin?: LoginOrigin) {
    endWaits(token, origin).forEach((wait) => wait.resolve(token));
  }

  /** Give up one origin's wait for a login, keeping the prompt for any other still waiting */
  function cancelLogin(token: string, origin: LoginOrigin) {
    endWaits(token, origin);
  }

  /** Take the waits for a token's login, from one origin or all, and the prompt with the last */
  function endWaits(token: string, origin?: LoginOrigin): Wait[] {
    const waits = waiting.get(token) ?? [];
    const finished = waits.filter((wait) => !origin || wait.origin === origin);
    const remaining = waits.filter((wait) => !finished.includes(wait));

    if (remaining.length) {
      waiting.set(token, remaining);
    } else {
      waiting.delete(token);
      const messageHandler = messageHandlers.get(token);
      if (messageHandler) window.removeEventListener('message', messageHandler);
      messageHandlers.delete(token);
      popups.delete(token);
      if (promptToken === token) {
        continueLogin.value = undefined;
        promptToken = undefined;
        reconnecting.value = false;
        failure.value = undefined;
      }
    }

    return finished;
  }

  function waitForLogin(token: string, location: string, origin: LoginOrigin) {
    promptToken = token;
    reconnecting.value = token === cookieToken();
    continueLogin.value = (keepSignedIn = true) => {
      // A reconnection keeps the cookie it has, and so how long that lasts
      if (token !== cookieToken()) {
        // Without a max-age, the cookie lasts until the browser closes
        const lifetime = keepSignedIn ? ';max-age=31536000' : '';
        const secure = window.location.protocol === 'https:' ? ';Secure' : '';
        document.cookie = `token=${token};SameSite=Lax${secure}${lifetime}`;
      }
      if (!messageHandlers.has(token)) {
        const messageHandler = (e: MessageEvent<unknown>) => {
          if (e.data === 'heatmapper:logged-in') loggedIn(token);
          // Only this login's window: the calendar has its own
          if (!isLoginFailure(e.data) || e.source !== popups.get(token)) return;
          // The window stays open, showing what went wrong, until told it has been shown here.
          // The prompt stays too, as the server waits on the same login again.
          popups.get(token)!.postMessage(LOGIN_FAILURE_SHOWN, window.location.origin);
          const message = failureMessages[e.data.reason];
          if (message) failure.value = { message };
        };
        messageHandlers.set(token, messageHandler);
        window.addEventListener('message', messageHandler);
      }
      failure.value = undefined;
      const popup = openLoginWindow(location);
      if (popup) popups.set(token, popup);
      else
        failure.value = {
          message: 'Cannot open the Strava login, please allow pop-ups for this site',
        };
    };

    return new Promise<string>((resolve) => {
      waiting.set(token, [...(waiting.get(token) ?? []), { origin, resolve }]);
    });
  }

  return {
    continueLogin,
    reconnecting,
    failure,

    waitForLogin,
    loggedIn,
    cancelLogin,
  };
});
