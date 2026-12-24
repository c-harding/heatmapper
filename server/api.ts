import express from 'express';
import type * as ws from 'express-ws';

import { sameOrigin } from './request-utils';
import { ActivitiesHandler } from './routes/activities';
import { CalendarHandler } from './routes/calendar';
import { HookHandler } from './routes/hook';
import { NetworkHandler } from './routes/network';
import { getToken } from './routes/token';
import { UserHandler } from './routes/user';
import { type WebhookRelay } from './webhook-relay';

/**
 * The current model version. Increment this when making breaking changes to the API,
 * or changes that require a full re-download of user data.
 *
 * Change log:
 * - 8: The user in the handshake is a string.
 * - 7: Added isPrivate to all items, isCommute to activities.
 * - 6: Added isBike to gear.
 * - 5: Added device field to activities to comply with Garmin Connect rules.
 */
const MODEL_VERSION = 8;

export default function apiRouter(domain: string, wsInstance: ws.Instance, relay: WebhookRelay): express.Router {
  const router = express.Router() as ws.Router;
  wsInstance.applyTo(router);

  const activitiesHandler = new ActivitiesHandler(domain, MODEL_VERSION);
  router.ws('/activities', activitiesHandler.get);

  router.get('/token', getToken);

  const userHandler = new UserHandler(domain);
  router.get('/user', userHandler.get);
  router.get('/user/connect', userHandler.connect);
  router.delete('/user', userHandler.delete);

  const calendarHandler = new CalendarHandler(domain);
  const ownPages = sameOrigin(domain);
  router.get('/calendar/connect', calendarHandler.connect);
  router.patch('/calendar', ownPages, calendarHandler.update);
  router.delete('/calendar', ownPages, calendarHandler.delete);

  const networkHandler = new NetworkHandler(domain);
  router.get('/network', networkHandler.get);
  router.post('/network', ownPages, networkHandler.post);
  router.post('/network/places', ownPages, networkHandler.places);

  const hookHandler = new HookHandler(domain, relay);
  router.post('/hook/relay/forwarded', hookHandler.forwarded);
  router.post('/hook/relay/peers', relay.signUp);
  router.post('/hook/relay/verification', relay.expectVerification);
  router.post('/hook/relay/subscription', relay.subscriptionMoved);
  router.get(['/hook', '/hook/:token'], hookHandler.get);
  router.post(['/hook', '/hook/:token'], hookHandler.post);

  return router;
}
