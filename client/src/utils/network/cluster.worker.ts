import { clusterActivities, type ClusterInput } from './cluster';

export interface ClusterRequest {
  request: number;
  activities: ClusterInput[];
}

export interface ClusterResponse {
  request: number;
  clusters: string[][];
}

addEventListener('message', ({ data }: MessageEvent<ClusterRequest>) => {
  const response: ClusterResponse = {
    request: data.request,
    clusters: clusterActivities(data.activities),
  };
  postMessage(response);
});
