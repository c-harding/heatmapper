import { type LatLng } from '@strava-heatmapper/shared/interfaces';

import {
  clusterActivities,
  clusterCentre,
  type ClusterInput,
  type Clusters,
  type NamedPoint,
} from './cluster';

export type ClusterRequest = { request: number; activities: ClusterInput[] } & (
  | { type: 'cluster'; named: NamedPoint[] }
  | { type: 'centre' }
);

export type ClusterResponse =
  | { request: number; type: 'cluster'; clusters: Clusters }
  | { request: number; type: 'centre'; centre: LatLng | undefined };

addEventListener('message', ({ data }: MessageEvent<ClusterRequest>) => {
  const response: ClusterResponse =
    data.type === 'cluster'
      ? {
          request: data.request,
          type: 'cluster',
          clusters: clusterActivities(data.activities, data.named),
        }
      : { request: data.request, type: 'centre', centre: clusterCentre(data.activities) };
  postMessage(response);
});
