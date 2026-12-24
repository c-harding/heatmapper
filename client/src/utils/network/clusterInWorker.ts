import { type ClusterInput } from './cluster';
import { type ClusterRequest, type ClusterResponse } from './cluster.worker';

/** The rejection of a call that a later one replaced before it finished. */
export class SupersededError extends Error {
  constructor() {
    super('Replaced by a later clustering');
    this.name = 'SupersededError';
  }
}

let worker: Worker | undefined;
let running: { request: number; reject: (reason: Error) => void } | undefined;
let lastRequest = 0;

/**
 * Cluster activities off the main thread.
 *
 * A call made while another is running stops that one, which rejects with a SupersededError, as
 * its answer would be out of date.
 */
export function clusterInWorker(activities: readonly ClusterInput[]): Promise<string[][]> {
  if (running) {
    worker?.terminate();
    worker = undefined;
    running.reject(new SupersededError());
    running = undefined;
  }

  const current = (worker ??= new Worker(new URL('./cluster.worker.ts', import.meta.url), {
    type: 'module',
  }));
  const request = ++lastRequest;

  return new Promise((resolve, reject) => {
    const done = () => {
      current.removeEventListener('message', onMessage);
      current.removeEventListener('error', onError);
      if (running?.request === request) running = undefined;
    };
    const onMessage = ({ data }: MessageEvent<ClusterResponse>) => {
      if (data.request !== request) return;
      done();
      resolve(data.clusters);
    };
    const onError = (event: ErrorEvent) => {
      done();
      reject(new Error(event.message));
    };
    current.addEventListener('message', onMessage);
    current.addEventListener('error', onError);
    running = {
      request,
      reject: (reason) => {
        done();
        reject(reason);
      },
    };

    const message: ClusterRequest = {
      request,
      activities: activities.map(({ id, map }) => ({ id, map })),
    };
    current.postMessage(message);
  });
}
