import polyline from '@mapbox/polyline';

/** How close, in metres, two activities must come anywhere along their lines to connect. */
export const JOIN_DISTANCE = 40;

export interface ClusterInput {
  id: string;
  map: string;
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
      const phi = (Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI) / 180;
      points.x[index] = EARTH_RADIUS * ((lng * Math.PI) / 180);
      points.y[index] = EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2));
      points.cos[index] = Math.cos(phi);
      points.owner[index] = owner;
      index += 1;
    }
  });
  return points;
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
  const near = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => {
    const ux = rx - qx,
      uy = ry - qy;
    const length = ux * ux + uy * uy;
    const t = length ? Math.max(0, Math.min(1, ((px - qx) * ux + (py - qy) * uy) / length)) : 0;
    return (px - qx - t * ux) ** 2 + (py - qy - t * uy) ** 2 <= limitSquared;
  };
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
 * lines, directly or through others.
 *
 * Every segment is filed in the grid cells it passes through, the cells at least twice the join
 * distance across, so two segments that come close enough are in the same cell or neighbouring
 * ones. Only those pairs are measured, and none from activities already grouped together.
 *
 * @returns the groups as lists of activity ids, largest first
 */
export function clusterActivities(
  activities: readonly ClusterInput[],
  joinDistance = JOIN_DISTANCE,
): string[][] {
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

  const byRoot = new Map<number, string[]>();
  activities.forEach(({ id }, index) => {
    const root = groups.find(index);
    const group = byRoot.get(root);
    if (group) group.push(id);
    else byRoot.set(root, [id]);
  });
  return [...byRoot.values()].sort((a, b) => b.length - a.length);
}
