import { type LatLng } from '@strava-heatmapper/shared/interfaces';

import {
  clusterActivities,
  type ClusterInput,
  type ClusterPlace,
  clusterPlace,
  clusterPlaces,
  type Clusters,
  type NamedPoint,
  type NearestCluster,
  nearestClusters,
} from './cluster';

export type ClusterRequest = { request: number; activities: ClusterInput[] } & (
  | { type: 'cluster'; named: NamedPoint[] }
  /** The activities of several clusters one after another, `sizes` saying how many each has */
  /** With `secondary`, each cluster's secondary centres after its own place */
  | { type: 'places'; sizes: number[]; secondary: boolean }
  | { type: 'nearest'; sizes: number[]; towns: LatLng[] }
);

export type ClusterResponse =
  | { request: number; type: 'cluster'; clusters: Clusters }
  | { request: number; type: 'places'; places: ClusterPlace[][] }
  | { request: number; type: 'nearest'; clusters: (NearestCluster | undefined)[] };

function split(activities: ClusterInput[], sizes: number[]): ClusterInput[][] {
  let start = 0;
  return sizes.map((size) => activities.slice(start, (start += size)));
}

function answer(data: ClusterRequest): ClusterResponse {
  const { request } = data;
  switch (data.type) {
    case 'cluster':
      return { request, type: 'cluster', clusters: clusterActivities(data.activities, data.named) };
    case 'places':
      return {
        request,
        type: 'places',
        places: split(data.activities, data.sizes).map((activities) =>
          data.secondary
            ? clusterPlaces(activities)
            : [clusterPlace(activities) ?? []].flat().map((place) => ({
                ...place,
                activities: activities.length,
              })),
        ),
      };
    case 'nearest':
      return {
        request,
        type: 'nearest',
        clusters: nearestClusters(split(data.activities, data.sizes), data.towns),
      };
  }
}

addEventListener('message', ({ data }: MessageEvent<ClusterRequest>) => {
  postMessage(answer(data));
});
