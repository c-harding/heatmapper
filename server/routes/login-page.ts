import { LOGIN_FAILURE_SHOWN, type LoginFailedMessage, type LoginFailure } from '@strava-heatmapper/shared/interfaces';
import { type Response } from 'express';
import { AbortError, FetchError } from 'node-fetch';

import LoginError, { WrongAthlete } from '../login-error';
import { StravaError } from '../strava/raw-api';

const pages: Record<LoginFailure | 'logged-in', { status: number; title: string; text: string }> = {
  'logged-in': {
    status: 200,
    title: 'Logged in',
    text: 'Logging in successful, you may now close this window or <a href="/">return to the map.</a>',
  },
  cancelled: {
    status: 200,
    title: 'Login cancelled',
    text: 'Heatmapper was not given access to Strava. You may now close this window.',
  },
  busy: {
    status: 503,
    title: 'Strava is busy',
    text: 'Strava is busy. Close this window, and try again in a few minutes.',
  },
  unreachable: {
    status: 502,
    title: 'Cannot reach Strava',
    text: 'Heatmapper cannot reach Strava. Close this window, and try again later.',
  },
  'wrong-athlete': {
    status: 403,
    title: 'Signed in as someone else',
    text: 'You signed in to Strava as someone other than the athlete signed in to Heatmapper. Close this window, and try again as yourself.',
  },
  'signed-out': {
    status: 401,
    title: 'Sign in again',
    text: 'You are no longer signed in to Heatmapper. Close this window, sign in again, and then create the calendar link.',
  },
  failed: {
    status: 400,
    title: 'Cannot log in',
    text: 'This token is not recognised. Perhaps it has expired, or already been used.',
  },
};

/** Tells the window that opened this one, and closes once it has shown what happened */
const script = (outcome: LoginFailure | 'logged-in') =>
  outcome === 'logged-in'
    ? `window.opener?.postMessage('heatmapper:logged-in', location.origin);
      if (window.opener) window.close();`
    : `if (window.opener) {
        window.addEventListener('message', (e) => {
          if (e.source === window.opener && e.data === ${JSON.stringify(LOGIN_FAILURE_SHOWN)}) window.close();
        });
        window.opener.postMessage(${JSON.stringify({ type: 'heatmapper:login-failed', reason: outcome } satisfies LoginFailedMessage)}, location.origin);
      }`;

/** The page a login window ends on */
export function sendLoginPage(res: Response, outcome: LoginFailure | 'logged-in', status = pages[outcome].status) {
  const { title, text } = pages[outcome];
  res
    .status(status)
    .type('html')
    .send(
      `<!doctype html>
<html>
  <head>
    <title>${title}</title>
  </head>
  <body>
    <p>${text}</p>
    <script>
      ${script(outcome)}
    </script>
  </body>
</html>
`,
    );
}

/** Why a login failed, from what it threw */
export function loginFailure(e: unknown): LoginFailure {
  if (e instanceof WrongAthlete) return 'wrong-athlete';
  if (e instanceof StravaError && (e.status === 429 || e.status >= 500)) return 'busy';
  if (e instanceof FetchError || e instanceof AbortError) return 'unreachable';
  return 'failed';
}

/** Whether a failure was the server's own, rather than the login's */
export const unexpected = (e: unknown) =>
  !(e instanceof LoginError || e instanceof StravaError || e instanceof FetchError || e instanceof AbortError);
