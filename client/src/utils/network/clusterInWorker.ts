import { type LatLng } from '@strava-heatmapper/shared/interfaces';

import {
  type ClusterInput,
  type ClusterPlace,
  type Clusters,
  type NamedPoint,
  type NearestCluster,
} from './cluster';
import { type ClusterRequest, type ClusterResponse } from './cluster.worker';

/** The rejection of a call that a later one replaced before it finished. */
export class SupersededError extends Error {
  constructor() {
    super('Replaced by a later clustering');
    this.name = 'SupersededError';
  }
}

const makeWorker = () =>
  new Worker(new URL('./cluster.worker.ts', import.meta.url), { type: 'module' });

let lastRequest = 0;

type Message =
  | { type: 'cluster'; named: NamedPoint[] }
  | { type: 'places'; sizes: number[]; secondary: boolean }
  | { type: 'nearest'; sizes: number[]; towns: LatLng[] }
  | { type: 'countries'; sizes: number[] };

/** Sends a request to a worker, and settles with its answer, or with `cancel`'s reason. */
function ask(
  worker: Worker,
  activities: readonly ClusterInput[],
  message: Message,
  onCancel?: (cancel: (reason: Error) => void) => void,
): Promise<ClusterResponse> {
  const request = ++lastRequest;
  return new Promise((resolve, reject) => {
    const done = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const onMessage = ({ data }: MessageEvent<ClusterResponse>) => {
      if (data.request !== request) return;
      done();
      resolve(data);
    };
    const onError = (event: ErrorEvent) => {
      done();
      reject(new Error(event.message));
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    onCancel?.((reason) => {
      done();
      reject(reason);
    });

    const sent: ClusterRequest = {
      request,
      activities: activities.map(({ id, map }) => ({ id, map })),
      ...message,
    };
    worker.postMessage(sent);
  });
}

let clusterWorker: Worker | undefined;
let cancelRunning: ((reason: Error) => void) | undefined;

/**
 * Cluster activities off the main thread, and find the cluster each named point belongs to.
 *
 * A call made while another is running stops that one, which rejects with a SupersededError, as
 * its answer would be out of date.
 */
export async function clusterInWorker(
  activities: readonly ClusterInput[],
  named: readonly NamedPoint[],
): Promise<Clusters> {
  if (cancelRunning) {
    clusterWorker?.terminate();
    clusterWorker = undefined;
    cancelRunning(new SupersededError());
  }
  const worker = (clusterWorker ??= makeWorker());
  let cancel: ((reason: Error) => void) | undefined;
  try {
    const response = await ask(worker, activities, { type: 'cluster', named: [...named] }, (c) => {
      cancel = cancelRunning = c;
    });
    if (response.type !== 'cluster') throw new Error('Not an answer to clustering');
    return response.clusters;
  } finally {
    if (cancelRunning === cancel) cancelRunning = undefined;
  }
}

/** A worker of its own, so that clustering again does not stop it */
let placeWorker: Worker | undefined;

/**
 * For each cluster, the point on its lines that the most of its activities pass near, and how far
 * from there to look for a town to name it after, then with `secondary` the same for each of its
 * secondary centres, off the main thread. None for a cluster without lines.
 */
export async function placesInWorker(
  clusters: readonly (readonly ClusterInput[])[],
  secondary = false,
): Promise<ClusterPlace[][]> {
  const response = await ask((placeWorker ??= makeWorker()), clusters.flat(), {
    type: 'places',
    sizes: clusters.map((cluster) => cluster.length),
    secondary,
  });
  if (response.type !== 'places') throw new Error('Not an answer to places');
  return response.places;
}

/** For each town, which of the clusters has lines passing nearest it, and how near, off the main thread. */
export async function nearestInWorker(
  clusters: readonly (readonly ClusterInput[])[],
  towns: readonly LatLng[],
): Promise<(NearestCluster | undefined)[]> {
  const response = await ask((placeWorker ??= makeWorker()), clusters.flat(), {
    type: 'nearest',
    sizes: clusters.map((cluster) => cluster.length),
    towns: towns.map(([lat, lng]): LatLng => [lat, lng]),
  });
  if (response.type !== 'nearest') throw new Error('Not an answer to nearest clusters');
  return response.clusters;
}

/** For each cluster, the countries its lines are in, by ISO code, most first, off the main thread. */
export async function countriesInWorker(
  clusters: readonly (readonly ClusterInput[])[],
): Promise<string[][]> {
  const response = await ask((placeWorker ??= makeWorker()), clusters.flat(), {
    type: 'countries',
    sizes: clusters.map((cluster) => cluster.length),
  });
  if (response.type !== 'countries') throw new Error('Not an answer to countries');
  return response.countries;
}
