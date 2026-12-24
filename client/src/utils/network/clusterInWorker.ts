import { type LatLng } from '@strava-heatmapper/shared/interfaces';

import { type ClusterInput, type Clusters, type NamedPoint } from './cluster';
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

type Message = { type: 'cluster'; named: NamedPoint[] } | { type: 'centre' };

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
let centreWorker: Worker | undefined;

/** The point on a cluster's lines that the most of its activities pass near, off the main thread. */
export async function centreInWorker(
  activities: readonly ClusterInput[],
): Promise<LatLng | undefined> {
  const response = await ask((centreWorker ??= makeWorker()), activities, { type: 'centre' });
  if (response.type !== 'centre') throw new Error('Not an answer to a centre');
  return response.centre;
}
