import { SESSIONS_DIR } from '@strava-heatmapper/shared/config/dotenv';
import {
  applyNetworkChange,
  MAX_PLACES_PER_REQUEST,
  type NetworkChange,
  type NetworkData,
  type PlaceQuery,
  readNetworkChange,
  readPlaceQuery,
  withinNetworkLimits,
} from '@strava-heatmapper/shared/interfaces';
import { type Request, type RequestHandler } from 'express';
import { readFile } from 'fs/promises';
import { join } from 'path';

import { townsNearAll } from '../places';
import { extractRequestToken } from '../request-utils';
import { Strava } from '../strava';
import { deleteFile, updateFile } from '../strava/file';

/** The most changes taken in one request */
const MAX_CHANGES = 500;
/** The most an athlete's network data may take up, as JSON */
const MAX_SIZE = 1_000_000;

const networkFile = (athlete: string) => join(SESSIONS_DIR, `network-${athlete}.json`);

const emptyData = (): NetworkData => ({ profiles: [], names: {} });

class TooLarge extends Error {}

/** Deletes an athlete's network data, as when they take away the app's access. */
export async function deleteNetworkData(athlete: string): Promise<void> {
  await deleteFile(networkFile(athlete));
}

/** An athlete's network profiles and cluster names, kept for each of their browsers */
export class NetworkHandler {
  constructor(readonly domain: string) {}

  /** The athlete signed in to this browser, if any */
  private async athlete(req: Request): Promise<string | undefined> {
    const strava = new Strava(this.domain, extractRequestToken(req), null);
    return (await strava.hasToken()) ? await strava.getUserId() : undefined;
  }

  readonly get: RequestHandler = async (req, res) => {
    const athlete = await this.athlete(req).catch(() => undefined);
    if (!athlete) {
      res.status(401).send({ type: 'Unauthorized', error: 'Not signed in' });
      return;
    }
    try {
      res.send(JSON.parse(await readFile(networkFile(athlete), 'utf-8')));
    } catch {
      res.send(emptyData());
    }
  };

  /**
   * Applies the changes sent, in order, and answers with the data they leave. One that would go
   * past a limit is left out, as another browser may have reached it first, and the sender takes
   * on the data without it.
   */
  readonly post: RequestHandler = async (req, res) => {
    const { changes } = (req.body ?? {}) as { changes?: unknown };
    let parsed: NetworkChange[];
    try {
      if (!Array.isArray(changes) || changes.length > MAX_CHANGES) {
        throw new TypeError(`Send changes, as an array of at most ${MAX_CHANGES}`);
      }
      parsed = changes.map(readNetworkChange);
    } catch (e) {
      res.status(400).send({ type: 'Bad Request', error: (e as Error).message });
      return;
    }
    const athlete = await this.athlete(req).catch(() => undefined);
    if (!athlete) {
      res.status(401).send({ type: 'Unauthorized', error: 'Not signed in' });
      return;
    }
    try {
      const data = await updateFile<NetworkData>(networkFile(athlete), emptyData, (data) => {
        for (const change of parsed) {
          if (withinNetworkLimits(data, change)) applyNetworkChange(data, change);
        }
        if (JSON.stringify(data).length > MAX_SIZE) throw new TooLarge();
      });
      res.send(data);
    } catch (e) {
      if (e instanceof TooLarge) {
        res.status(413).send({ type: 'Payload Too Large', error: 'Too many names' });
        return;
      }
      console.error('Could not change network data:', e);
      res.status(500).send({ type: 'Internal Server Error' });
    }
  };

  /** Answers points with the towns that clusters centred there might be named after. */
  readonly places: RequestHandler = async (req, res) => {
    const { places } = (req.body ?? {}) as { places?: unknown };
    let parsed: PlaceQuery[];
    try {
      if (!Array.isArray(places) || places.length > MAX_PLACES_PER_REQUEST) {
        throw new TypeError(`Send places, as an array of at most ${MAX_PLACES_PER_REQUEST}`);
      }
      parsed = places.map(readPlaceQuery);
    } catch (e) {
      res.status(400).send({ type: 'Bad Request', error: (e as Error).message });
      return;
    }
    if (!(await this.athlete(req).catch(() => undefined))) {
      res.status(401).send({ type: 'Unauthorized', error: 'Not signed in' });
      return;
    }
    res.send({ towns: await townsNearAll(parsed) });
  };
}
