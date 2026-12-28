import polyline from '@mapbox/polyline';
import {
  feature,
  featuresContaining,
  iso1A2Code,
  type Level,
  type RegionFeature,
} from '@rapideditor/country-coder';

import { type ClusterInput } from './cluster';

type Bbox = [number, number, number, number];

/** Few enough points to look up one by one rather than divide further */
const FEW_POINTS = 32;

/** Divisions after which the points are looked up one by one, as for points on a border */
const MAX_DEPTH = 24;

/** The levels with an ISO code of their own: Gibraltar as GI, but Tenerife as ES */
const CODED_LEVELS = new Set<Level>(['territory', 'country']);

/** The ISO code of a feature, or else of the smallest group of it with one, as GB for England */
function codeOf({ properties }: RegionFeature): string | undefined {
  if (properties.iso1A2 && CODED_LEVELS.has(properties.level)) return properties.iso1A2;
  for (const group of properties.groups) {
    const found = feature(group);
    if (found?.properties.iso1A2 && CODED_LEVELS.has(found.properties.level)) {
      return found.properties.iso1A2;
    }
  }
  return undefined;
}

/** The countries whose land overlaps a rectangle */
function countriesIn(bbox: Bbox): string[] {
  const features = featuresContaining(bbox);
  // Those found only as a group of another, as Britain is of Gibraltar, need not overlap it
  const groups = new Set(features.flatMap(({ properties }) => properties.groups));
  const codes = features.flatMap((found) =>
    groups.has(found.properties.id) ? [] : [codeOf(found) ?? []].flat(),
  );
  return [...new Set(codes)];
}

function bboxOf(points: readonly [number, number][]): Bbox {
  const bbox: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) {
    bbox[0] = Math.min(bbox[0], lng);
    bbox[1] = Math.min(bbox[1], lat);
    bbox[2] = Math.max(bbox[2], lng);
    bbox[3] = Math.max(bbox[3], lat);
  }
  return bbox;
}

/**
 * The countries a cluster's lines are in, by ISO code, those with the most points first. Points at
 * sea count for none. Points in a rectangle that only one country's land overlaps are that
 * country's without looking each up, so that only those near a border are.
 */
export function clusterCountries(activities: readonly ClusterInput[]): string[] {
  const points = activities.flatMap(({ map }) =>
    polyline.decode(map).map(([lat, lng]): [number, number] => [lng, lat]),
  );
  const counts = new Map<string, number>();
  const add = (code: string, count: number) => counts.set(code, (counts.get(code) ?? 0) + count);

  const tally = (points: [number, number][], depth: number) => {
    const bbox = bboxOf(points);
    const codes = countriesIn(bbox);
    if (codes.length <= 1) {
      if (codes.length) add(codes[0], points.length);
      return;
    }
    if (points.length <= FEW_POINTS || depth >= MAX_DEPTH) {
      for (const point of points) {
        const code = iso1A2Code(point, { level: 'territory' });
        if (code) add(code, 1);
      }
      return;
    }
    const midLng = (bbox[0] + bbox[2]) / 2;
    const midLat = (bbox[1] + bbox[3]) / 2;
    const quarters: [number, number][][] = [[], [], [], []];
    for (const point of points) {
      quarters[(point[0] < midLng ? 0 : 1) + (point[1] < midLat ? 0 : 2)].push(point);
    }
    for (const quarter of quarters) if (quarter.length) tally(quarter, depth + 1);
  };
  if (points.length) tally(points, 0);

  return [...counts].sort(([, a], [, b]) => b - a).map(([code]) => code);
}
