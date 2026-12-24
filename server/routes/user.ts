import { type RequestHandler } from 'express';

import LoginError, { InvalidLogin } from '../login-error';
import { extractRequestToken, requestLogin } from '../request-utils';
import { Strava } from '../strava';
import { sendLoginPage } from './login-page';

export class UserHandler {
  constructor(readonly domain: string) {}

  readonly get: RequestHandler = async (req, res) => {
    const stravaApi = new Strava(this.domain, extractRequestToken(req), requestLogin(res));
    try {
      const athlete = await stravaApi.getUserInfo();
      res.send(athlete);
    } catch (e) {
      // Not 403, which the client takes as a request to log in
      if (e instanceof InvalidLogin) {
        res.status(401).send({ type: 'Unauthorized', error: e.message });
        return;
      }
      if (e) console.error('Got error fetching the user info:', e);
      res.status(500).send({ type: 'Internal Server Error', error: e });
    }
  };

  /**
   * Opened by the app as a login window: asks Strava again for this browser's permissions, on its
   * consent page, keeping the session and its cookie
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
      if (!(await strava.hasToken())) throw new InvalidLogin('Not signed in');
      await strava.authorise();
    } catch (e) {
      // The login has already been asked for, and came to nothing
      if (res.headersSent) return;
      if (e instanceof LoginError) {
        sendLoginPage(res, 'signed-out');
      } else {
        console.error('Could not authorise again:', e);
        sendLoginPage(res, 'failed', 500);
      }
    }
  };

  readonly delete: RequestHandler = async (req, res) => {
    const global = 'global' in req.query;

    const stravaApi = new Strava(this.domain, extractRequestToken(req), null);
    try {
      await stravaApi.logout(global);
      res.status(204).send();
    } catch (e) {
      console.error('Got error logging out:', e);
      res.status(500).send({ type: 'Internal Server Error', error: e });
    }
  };
}
