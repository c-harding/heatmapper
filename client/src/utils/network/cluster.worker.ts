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
  | { type: 'countries'; sizes: number[] }
);

export type ClusterResponse =
  | { request: number; type: 'cluster'; clusters: Clusters }
  | { request: number; type: 'places'; places: ClusterPlace[][] }
  | { request: number; type: 'nearest'; clusters: (NearestCluster | undefined)[] }
  | { request: number; type: 'countries'; countries: string[][] };

function split(activities: ClusterInput[], sizes: number[]): ClusterInput[][] {
  let start = 0;
  return sizes.map((size) => activities.slice(start, (start += size)));
}

async function answer(data: ClusterRequest): Promise<ClusterResponse> {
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
    case 'countries': {
      // Only when asked, as the borders are large
      const { clusterCountries } = await import('./countries');
      return {
        request,
        type: 'countries',
        countries: split(data.activities, data.sizes).map(clusterCountries),
      };
    }
  }
}

addEventListener('message', ({ data }: MessageEvent<ClusterRequest>) => {
  // A failure as an error event, as a throw in a handler would be, for the page to reject with
  answer(data).then(postMessage, reportError);
});
