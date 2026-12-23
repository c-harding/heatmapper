import { type RequestHandler } from 'express';

import LoginError from '../login-error';
import { extractRequestToken } from '../request-utils';
import { Strava } from '../strava';
import { sendLoginPage } from './login-page';

/** The app's own requests for its calendar link */
export class CalendarHandler {
  constructor(readonly domain: string) {}

  /** The browser's own session, if it is signed in */
  private async browserSession(req: Parameters<RequestHandler>[0]): Promise<Strava | undefined> {
    const strava = new Strava(this.domain, extractRequestToken(req), null);
    return (await strava.hasToken()) ? strava : undefined;
  }

  /**
   * Opened by the app as the calendar's login window: creates the link by logging in to Strava on
   * the calendar's behalf, sending the window there, or reports that there is one already
   */
  readonly connect: RequestHandler = async (req, res) => {
    // A page of another site cannot start one, though a link typed in or followed can
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') {
      res.status(403).send('Forbidden');
      return;
    }
    const strava = new Strava(this.domain, extractRequestToken(req), async (_token, url) => {
      res.redirect(url);
      return false;
    });
    try {
      await strava.createCalendar();
      // There is one already: the window tells the app so, as after a login
      sendLoginPage(res, 'logged-in');
    } catch (e) {
      // The calendar's login has already been asked for, and came to nothing
      if (res.headersSent) return;
      if (e instanceof LoginError) {
        sendLoginPage(res, 'signed-out');
      } else {
        console.error('Could not create a calendar:', e);
        sendLoginPage(res, 'failed', 500);
      }
    }
  };

  readonly delete: RequestHandler = async (req, res) => {
    const strava = await this.browserSession(req);
    if (!strava) {
      res.status(401).send({ type: 'Unauthorized', error: 'Not signed in' });
      return;
    }
    try {
      await strava.deleteCalendar();
      res.status(204).send();
    } catch (e) {
      console.error('Could not delete a calendar:', e);
      res.status(500).send({ type: 'Internal Server Error' });
    }
  };
}
