import polyline from '@mapbox/polyline';
import {
  type LatLng,
  MAX_PLACE_REACH,
  type PlaceQuery,
} from '@strava-heatmapper/shared/interfaces';

/** How close, in metres, two activities must come anywhere along their lines to connect. */
export const JOIN_DISTANCE = 40;

export interface ClusterInput {
  id: string;
  map: string;
}

/** A cluster name's point, to find the cluster it belongs to */
export interface NamedPoint {
  key: string;
  at: LatLng;
}

export interface Clusters {
  /** The groups as lists of activity ids, largest first */
  groups: string[][];
  /** For each named point placed, the index of its group */
  placed: Record<string, number>;
}

const EARTH_RADIUS = 6378137;

/** Past this the Mercator scale runs away, and no route goes there */
const MAX_LATITUDE = 85;

class UnionFind {
  private readonly parent: Int32Array;
  private readonly size: Int32Array;

  constructor(count: number) {
    this.parent = Int32Array.from({ length: count }, (_, index) => index);
    this.size = new Int32Array(count).fill(1);
  }

  find(index: number): number {
    let root = index;
    while (this.parent[root] !== root) {
      this.parent[root] = this.parent[this.parent[root]];
      root = this.parent[root];
    }
    return root;
  }

  union(a: number, b: number): void {
    let rootA = this.find(a);
    let rootB = this.find(b);
    if (rootA === rootB) return;
    if (this.size[rootA] < this.size[rootB]) [rootA, rootB] = [rootB, rootA];
    this.parent[rootB] = rootA;
    this.size[rootA] += this.size[rootB];
  }
}

/** Every activity's points, in Mercator metres, one after another. */
interface Points {
  x: Float64Array;
  y: Float64Array;
  /** The Mercator scale at each point: a metre on the ground is 1 / cos metres on the map */
  cos: Float64Array;
  /** The activity each point belongs to */
  owner: Int32Array;
}

const toMercator = (lat: number, lng: number) => {
  const phi = (Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI) / 180;
  return {
    x: EARTH_RADIUS * ((lng * Math.PI) / 180),
    y: EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
    cos: Math.cos(phi),
  };
};

function project(activities: readonly ClusterInput[]): Points {
  const lines = activities.map(({ map }) => polyline.decode(map));
  const count = lines.reduce((sum, line) => sum + line.length, 0);
  const points: Points = {
    x: new Float64Array(count),
    y: new Float64Array(count),
    cos: new Float64Array(count),
    owner: new Int32Array(count),
  };
  let index = 0;
  lines.forEach((line, owner) => {
    for (const [lat, lng] of line) {
      const { x, y, cos } = toMercator(lat, lng);
      points.x[index] = x;
      points.y[index] = y;
      points.cos[index] = cos;
      points.owner[index] = owner;
      index += 1;
    }
  });
  return points;
}

/** The squared distance from (px, py) to the segment (qx, qy)→(rx, ry) */
function squaredDistance(px: number, py: number, qx: number, qy: number, rx: number, ry: number) {
  const ux = rx - qx,
    uy = ry - qy;
  const length = ux * ux + uy * uy;
  const t = length ? Math.max(0, Math.min(1, ((px - qx) * ux + (py - qy) * uy) / length)) : 0;
  return (px - qx - t * ux) ** 2 + (py - qy - t * uy) ** 2;
}

/** Whether segments a→a+1 and b→b+1 come within `limit`, in the plane of the points. */
function segmentsWithin(points: Points, a: number, b: number, limit: number): boolean {
  const { x, y } = points;
  const ax = x[a],
    ay = y[a],
    bx = x[a + 1],
    by = y[a + 1];
  const cx = x[b],
    cy = y[b],
    dx = x[b + 1],
    dy = y[b + 1];

  const cross = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) =>
    (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  const limitSquared = limit * limit;
  const near = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    squaredDistance(px, py, qx, qy, rx, ry) <= limitSquared;
  return (
    near(ax, ay, cx, cy, dx, dy) ||
    near(bx, by, cx, cy, dx, dy) ||
    near(cx, cy, ax, ay, bx, by) ||
    near(dx, dy, ax, ay, bx, by)
  );
}

/** Cells either side of a cell's own, so each neighbouring pair is visited once */
const FORWARD_NEIGHBOURS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

/** Packs a cell's coordinates into one number, well inside the safe integer range */
const cellKey = (column: number, row: number) => column * 2 ** 26 + row;

/**
 * Group activities that come within `joinDistance` metres of one another anywhere along their
 * lines, directly or through others, and find the group each named point belongs to: of those
 * whose lines pass within `joinDistance` of it, the one with the most activities that do. Lone
 * activities take no names, and a point no group passes is left out.
 *
 * Every segment is filed in the grid cells it passes through, the cells at least twice the join
 * distance across, so two segments that come close enough are in the same cell or neighbouring
 * ones. Only those pairs are measured, and none from activities already grouped together.
 */
export function clusterActivities(
  activities: readonly ClusterInput[],
  named: readonly NamedPoint[] = [],
  joinDistance = JOIN_DISTANCE,
): Clusters {
  const points = project(activities);
  const groups = new UnionFind(activities.length);

  const minCos = points.cos.reduce((min, cos) => Math.min(min, cos), 1);
  const cellSize = (2 * joinDistance) / minCos;
  const step = cellSize / 2;

  const cells = new Map<number, number[]>();
  const file = (key: number, segment: number) => {
    const cell = cells.get(key);
    if (!cell) cells.set(key, [segment]);
    else if (cell[cell.length - 1] !== segment) cell.push(segment);
  };

  for (let segment = 0; segment + 1 < points.owner.length; segment++) {
    if (points.owner[segment] !== points.owner[segment + 1]) continue;
    const x0 = points.x[segment],
      y0 = points.y[segment];
    const x1 = points.x[segment + 1],
      y1 = points.y[segment + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = 0; k <= steps; k++) {
      const column = Math.floor((x0 + ((x1 - x0) * k) / steps) / cellSize);
      const row = Math.floor((y0 + ((y1 - y0) * k) / steps) / cellSize);
      file(cellKey(column, row), segment);
    }
  }

  const tryPair = (a: number, b: number) => {
    const ownerA = points.owner[a],
      ownerB = points.owner[b];
    if (ownerA === ownerB || groups.find(ownerA) === groups.find(ownerB)) return;
    // The join distance in map metres, at the latitude of the pair
    const limit = joinDistance / ((points.cos[a] + points.cos[b]) / 2);
    if (segmentsWithin(points, a, b, limit)) groups.union(ownerA, ownerB);
  };

  const rootOf = (segment: number) => groups.find(points.owner[segment]);

  for (const [key, cell] of cells) {
    const column = Math.round(key / 2 ** 26);
    const row = key - column * 2 ** 26;
    const neighbours = FORWARD_NEIGHBOURS.map(([dColumn, dRow]) =>
      cells.get(cellKey(column + dColumn, row + dRow)),
    ).filter((other) => !!other);

    // Most cells on well-trodden ground hold one group by now, with nothing left to join
    const root = rootOf(cell[0]);
    const mixed = (list: number[]) => list.some((segment) => rootOf(segment) !== root);
    if (!mixed(cell) && !neighbours.some(mixed)) continue;

    for (let i = 0; i < cell.length; i++) {
      for (let j = i + 1; j < cell.length; j++) tryPair(cell[i], cell[j]);
    }
    for (const other of neighbours) {
      for (const a of cell) for (const b of other) tryPair(a, b);
    }
  }

  const byRoot = new Map<number, number[]>();
  activities.forEach((_, index) => {
    const root = groups.find(index);
    const group = byRoot.get(root);
    if (group) group.push(index);
    else byRoot.set(root, [index]);
  });
  const sorted = [...byRoot.values()].sort((a, b) => b.length - a.length);
  const groupOf = new Int32Array(activities.length);
  sorted.forEach((members, group) => {
    for (const index of members) groupOf[index] = group;
  });

  const placed: Record<string, number> = {};
  for (const { key, at } of named) {
    const { x, y, cos } = toMercator(...at);
    const limitSquared = (joinDistance / cos) ** 2;
    const column = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);
    const near = new Set<number>();
    for (let dColumn = -1; dColumn <= 1; dColumn++) {
      for (let dRow = -1; dRow <= 1; dRow++) {
        for (const segment of cells.get(cellKey(column + dColumn, row + dRow)) ?? []) {
          const owner = points.owner[segment];
          if (near.has(owner) || sorted[groupOf[owner]].length < 2) continue;
          const distance = squaredDistance(
            x,
            y,
            points.x[segment],
            points.y[segment],
            points.x[segment + 1],
            points.y[segment + 1],
          );
          if (distance <= limitSquared) near.add(owner);
        }
      }
    }
    const counts = new Map<number, number>();
    for (const owner of near) counts.set(groupOf[owner], (counts.get(groupOf[owner]) ?? 0) + 1);
    // The most activities near, then the larger group, which comes first
    let best: [group: number, count: number] | undefined;
    for (const [group, count] of counts) {
      if (!best || count > best[1] || (count === best[1] && group < best[0])) best = [group, count];
    }
    if (best) placed[key] = best[0];
  }

  return { groups: sorted.map((members) => members.map((index) => activities[index].id)), placed };
}

/** The size of the squares that activities are counted in, in metres on the ground */
const CENTRE_CELL = 20;

/**
 * Lines flattened about the first point, in metres, one for each activity, with the scales back to
 * degrees
 */
interface FlatLines {
  lines: [number, number][][];
  lat0: number;
  lng0: number;
  xScale: number;
  yScale: number;
}

function flatten(activities: readonly ClusterInput[]): FlatLines | undefined {
  const decoded = activities.map(({ map }) => polyline.decode(map));
  const first = decoded.find((line) => line.length)?.[0];
  if (!first) return undefined;
  // Flat over a cluster's extent, in metres from its first point
  const [lat0, lng0] = first;
  const xScale = EARTH_RADIUS * (Math.PI / 180) * Math.cos((lat0 * Math.PI) / 180);
  const yScale = EARTH_RADIUS * (Math.PI / 180);
  const lines = decoded.map((line) =>
    line.map(([lat, lng]): [number, number] => [(lng - lng0) * xScale, (lat - lat0) * yScale]),
  );
  return { lines, lat0, lng0, xScale, yScale };
}

/**
 * Calls `visit` at points along every segment of the lines, no more than half a square apart,
 * so that each square a segment crosses is visited.
 */
function walkLines(
  lines: readonly (readonly [number, number][])[],
  visit: (x: number, y: number, owner: number, segment: number) => void,
) {
  lines.forEach((line, owner) => {
    for (let segment = 0; segment < line.length; segment++) {
      const [x0, y0] = line[segment];
      const [x1, y1] = line[Math.min(segment + 1, line.length - 1)];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CENTRE_CELL / 2)));
      for (let k = 0; k <= steps; k++) {
        visit(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, owner, segment);
      }
    }
  });
}

/** How many lines pass through each square, counting each line once */
function linesThrough(lines: readonly (readonly [number, number][])[]): Map<number, number> {
  const through = new Map<number, number>();
  const lastLine = new Map<number, number>();
  walkLines(lines, (x, y, owner) => {
    const cell = cellKey(Math.floor(x / CENTRE_CELL), Math.floor(y / CENTRE_CELL));
    if (lastLine.get(cell) !== owner) {
      lastLine.set(cell, owner);
      through.set(cell, (through.get(cell) ?? 0) + 1);
    }
  });
  return through;
}

/** The middle of a square, in metres */
function cellMiddle(cell: number): [number, number] {
  const column = Math.round(cell / 2 ** 26);
  const row = cell - column * 2 ** 26;
  return [(column + 0.5) * CENTRE_CELL, (row + 0.5) * CENTRE_CELL];
}

/**
 * The point on the activities' lines that the most of them pass within `reach` metres of, as
 * nearly as squares of CENTRE_CELL metres tell.
 *
 * Each line is counted in the squares it passes through, once each; the busiest squares are then
 * measured exactly, from the nearest point of a line to their middle.
 */
export function clusterCentre(
  activities: readonly ClusterInput[],
  reach = JOIN_DISTANCE,
  shortlist = 20,
): LatLng | undefined {
  const flattened = flatten(activities);
  if (!flattened) return undefined;
  const { lines: flat, lat0, lng0, xScale, yScale } = flattened;

  const big = 2 * reach;
  const through = linesThrough(flat);
  const segments = new Map<number, [line: number, segment: number][]>();
  walkLines(flat, (x, y, owner, segment) => {
    const square = cellKey(Math.floor(x / big), Math.floor(y / big));
    const list = segments.get(square);
    const last = list?.[list.length - 1];
    if (!list) segments.set(square, [[owner, segment]]);
    else if (last?.[0] !== owner || last[1] !== segment) list.push([owner, segment]);
  });

  const busiest = [...through].sort((a, b) => b[1] - a[1]).slice(0, shortlist);
  let best = { count: -1, x: 0, y: 0 };
  for (const [cell] of busiest) {
    const [tx, ty] = cellMiddle(cell);
    const near: [number, number][] = [];
    const bigColumn = Math.floor(tx / big);
    const bigRow = Math.floor(ty / big);
    for (let dColumn = -1; dColumn <= 1; dColumn++) {
      for (let dRow = -1; dRow <= 1; dRow++) {
        near.push(...(segments.get(cellKey(bigColumn + dColumn, bigRow + dRow)) ?? []));
      }
    }
    // On a line, at its point nearest the middle of the square
    let px = tx,
      py = ty,
      gap = Infinity;
    for (const [owner, segment] of near) {
      const [x, y] = flat[owner][segment];
      const distance = Math.hypot(x - tx, y - ty);
      if (distance < gap) [gap, px, py] = [distance, x, y];
    }
    const within = new Set<number>();
    for (const [owner, segment] of near) {
      if (within.has(owner)) continue;
      const line = flat[owner];
      const [qx, qy] = line[segment];
      const [rx, ry] = line[Math.min(segment + 1, line.length - 1)];
      if (squaredDistance(px, py, qx, qy, rx, ry) <= reach * reach) within.add(owner);
    }
    if (within.size > best.count) best = { count: within.size, x: px, y: py };
  }
  const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
  return [round(lat0 + best.y / yScale), round(lng0 + best.x / xScale)];
}

/** The least a cluster's place reaches, in km, so that a town at the edge of a small one counts */
const MIN_PLACE_REACH = 2;

/** How much further than most of a cluster's lines reach a town may be */
const PLACE_REACH_FACTOR = 1.5;

/** The share of a cluster's lines, each activity counting the same, that its spread takes in */
const SPREAD_SHARE = 0.75;

/**
 * Where to look for a town to name a cluster after: its centre, and a reach that grows with how
 * far from there three quarters of its lines go, so that a cluster across a city may be named
 * after it, but one around a town beside it may not.
 */
export function clusterPlace(activities: readonly ClusterInput[]): PlaceQuery | undefined {
  const at = clusterCentre(activities);
  if (!at) return undefined;
  const cos = Math.cos((at[0] * Math.PI) / 180);
  const kmPerDegree = (EARTH_RADIUS * Math.PI) / 180 / 1000;
  // Each point weighs as much as its activity's share of it, so that long ones count no more
  const points: { distance: number; weight: number }[] = [];
  let total = 0;
  for (const { map } of activities) {
    const line = polyline.decode(map);
    if (!line.length) continue;
    total += 1;
    for (const [lat, lng] of line) {
      const distance = Math.hypot((lng - at[1]) * cos, lat - at[0]) * kmPerDegree;
      points.push({ distance, weight: 1 / line.length });
    }
  }
  points.sort((a, b) => a.distance - b.distance);
  let spread = 0;
  let taken = 0;
  for (const { distance, weight } of points) {
    spread = distance;
    taken += weight;
    if (taken >= SPREAD_SHARE * total) break;
  }
  const reach = Math.min(MAX_PLACE_REACH, Math.max(MIN_PLACE_REACH, PLACE_REACH_FACTOR * spread));
  return { at, reach: Math.round(reach * 10) / 10 };
}

/** A centre of a cluster, where to look for towns around it, and how many activities it has */
export interface ClusterPlace extends PlaceQuery {
  activities: number;
}

/** How far a secondary centre must be from any busier point, in metres */
const PEAK_SEPARATION = 10_000;

/** How busy a secondary centre must be, as a share of the busiest point of its cluster */
const PEAK_SHARE = 0.1;

/** The fewest activities that make a secondary centre */
const MIN_PEAK = 3;

/** The most secondary centres a cluster is looked at for */
const MAX_SECONDARY = 3;

/**
 * Where to look for towns to name a cluster after: its own place first, then its secondary
 * centres, busiest first.
 *
 * A secondary centre is a point busier than any other within PEAK_SEPARATION, so a peak of its
 * own rather than the edge of a busier one, and about as busy as PEAK_SHARE of the busiest. Each
 * centre's reach, the cluster's own included, comes from the activities that pass nearer it than
 * any other centre.
 */
export function clusterPlaces(activities: readonly ClusterInput[]): ClusterPlace[] {
  const place = clusterPlace(activities);
  if (!place) return [];
  const main = { ...place, activities: activities.length };
  const flattened = flatten(activities);
  if (!flattened) return [main];
  const { lines } = flattened;

  const cells = [...linesThrough(lines)].sort((a, b) => b[1] - a[1]);
  const least = Math.max(MIN_PEAK, PEAK_SHARE * (cells[0]?.[1] ?? 0));
  // Squares seen so far, filed by PEAK_SEPARATION, to find any busier one near
  const seen = new Map<number, [x: number, y: number, count: number][]>();
  const peaks: [number, number][] = [];
  for (const [cell, count] of cells) {
    if (count < least || peaks.length > MAX_SECONDARY) break;
    const [x, y] = cellMiddle(cell);
    const column = Math.floor(x / PEAK_SEPARATION);
    const row = Math.floor(y / PEAK_SEPARATION);
    let busier = false;
    for (let i = -1; i <= 1 && !busier; i++) {
      for (let j = -1; j <= 1 && !busier; j++) {
        busier = (seen.get(cellKey(column + i, row + j)) ?? []).some(
          ([sx, sy, seenCount]) =>
            seenCount > count && Math.hypot(sx - x, sy - y) < PEAK_SEPARATION,
        );
      }
    }
    const square = cellKey(column, row);
    const list = seen.get(square);
    if (list) list.push([x, y, count]);
    else seen.set(square, [[x, y, count]]);
    // As busy as a peak near it, it is part of that one
    const taken = peaks.some(([px, py]) => Math.hypot(px - x, py - y) < PEAK_SEPARATION);
    if (!busier && !taken) peaks.push([x, y]);
  }
  if (peaks.length < 2) return [main];

  // Each activity goes to the peak its line passes nearest, the first being the main one's
  const groups = peaks.map((): ClusterInput[] => []);
  activities.forEach((activity, index) => {
    let nearest = 0;
    let gap = Infinity;
    for (const [x, y] of lines[index]) {
      peaks.forEach(([px, py], peak) => {
        const distance = Math.hypot(px - x, py - y);
        if (distance < gap) [gap, nearest] = [distance, peak];
      });
    }
    groups[nearest].push(activity);
  });
  // Its own reach from its own activities, as the others' lines would stretch it over their towns
  const own = clusterPlace(groups[0]) ?? main;
  return [
    { ...own, activities: groups[0].length },
    ...groups.slice(1).flatMap((group) => {
      const secondary = group.length >= MIN_PEAK && clusterPlace(group);
      return secondary ? [{ ...secondary, activities: group.length }] : [];
    }),
  ];
}

/** The size of the squares towns are looked for lines in, in Mercator metres */
const TOWN_CELL = 2000;

/** The cluster whose lines pass nearest a town, as an index, and how near, in metres */
export interface NearestCluster {
  cluster: number;
  distance: number;
}

/**
 * For each town, the cluster whose lines pass nearest it, looking no further than a town may be
 * suggested from.
 */
export function nearestClusters(
  clusters: readonly (readonly ClusterInput[])[],
  towns: readonly LatLng[],
): (NearestCluster | undefined)[] {
  const projected = towns.map(([lat, lng]) => toMercator(lat, lng));
  // The towns each square is near enough to
  const near = new Map<number, number[]>();
  projected.forEach(({ x, y, cos }, town) => {
    const rings = Math.ceil((MAX_PLACE_REACH * 1000) / cos / TOWN_CELL);
    const column = Math.floor(x / TOWN_CELL);
    const row = Math.floor(y / TOWN_CELL);
    for (let i = -rings; i <= rings; i++) {
      for (let j = -rings; j <= rings; j++) {
        const key = cellKey(column + i, row + j);
        const list = near.get(key);
        if (list) list.push(town);
        else near.set(key, [town]);
      }
    }
  });

  const best = towns.map(() => ({ distance: Infinity, cluster: undefined as number | undefined }));
  const crossed = new Set<number>();
  const measured = new Set<number>();
  clusters.forEach((activities, cluster) => {
    for (const { map } of activities) {
      const line = polyline.decode(map).map(([lat, lng]) => toMercator(lat, lng));
      for (let s = 0; s < line.length; s++) {
        const q = line[s];
        const r = line[Math.min(s + 1, line.length - 1)];
        // Every square the segment crosses, near enough
        const steps = Math.max(1, Math.ceil(Math.hypot(r.x - q.x, r.y - q.y) / (TOWN_CELL / 2)));
        crossed.clear();
        measured.clear();
        for (let k = 0; k <= steps; k++) {
          const key = cellKey(
            Math.floor((q.x + ((r.x - q.x) * k) / steps) / TOWN_CELL),
            Math.floor((q.y + ((r.y - q.y) * k) / steps) / TOWN_CELL),
          );
          if (crossed.has(key)) continue;
          crossed.add(key);
          for (const town of near.get(key) ?? []) {
            if (measured.has(town)) continue;
            measured.add(town);
            const { x, y } = projected[town];
            const distance = squaredDistance(x, y, q.x, q.y, r.x, r.y);
            if (distance < best[town].distance) best[town] = { distance, cluster };
          }
        }
      }
    }
  });
  return best.map(({ distance, cluster }, town) =>
    cluster === undefined
      ? undefined
      : { cluster, distance: Math.sqrt(distance) * projected[town].cos },
  );
}
