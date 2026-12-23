import { type RequestHandler } from 'express';

import { tokenExchange, validTokenCallback } from '../strava/token';
import { loginFailure, sendLoginPage, unexpected } from './login-page';

export const getToken: RequestHandler = async (req, res) => {
  if (req.query.error === 'access_denied') {
    sendLoginPage(res, 'cancelled');
    return;
  }
  if (!validTokenCallback(req.query)) {
    sendLoginPage(res, 'failed');
    return;
  }
  try {
    // The page tells the app the login worked, so is only sent once the session is saved
    await tokenExchange(req.query);
    sendLoginPage(res, 'logged-in');
  } catch (e) {
    if (unexpected(e)) {
      console.error('Could not complete a login:', e);
      sendLoginPage(res, 'failed', 500);
    } else {
      sendLoginPage(res, loginFailure(e));
    }
  }
};
