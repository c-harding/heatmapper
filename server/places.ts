import { MAX_TOWNS_PER_PLACE, type PlaceQuery, type Town } from '@strava-heatmapper/shared/interfaces';
import { readFile } from 'fs/promises';
import { join } from 'path';

/** Towns to suggest names from, as scripts/load-places.ts writes them: name, lat, lng, population */
const PLACES_FILE = process.env.PLACES_FILE || join(__dirname, 'data', 'places.tsv');

/** Towns smaller than this count as this size, so that a hamlet next door does not always win */
const MIN_POPULATION = 1000;

/** The size of the squares towns are filed in, in degrees */
const SQUARE = 0.1;
const COLUMNS = 360 / SQUARE;

const EARTH_RADIUS = 6371;

interface Places {
  names: string[];
  lat: Float32Array;
  lng: Float32Array;
  population: Float32Array;
  /** Each town's square, in order, with `order` giving the town in each place */
  squares: Int32Array;
  order: Int32Array;
}

const squareOf = (lat: number, lng: number) =>
  Math.floor((lat + 90) / SQUARE) * COLUMNS + Math.floor((lng + 180) / SQUARE);

async function load(): Promise<Places> {
  const lines = (await readFile(PLACES_FILE, 'utf-8')).split('\n').filter(Boolean);
  const names: string[] = [];
  const lat = new Float32Array(lines.length);
  const lng = new Float32Array(lines.length);
  const population = new Float32Array(lines.length);
  lines.forEach((line, i) => {
    const [name, latText, lngText, populationText] = line.split('\t');
    names.push(name);
    lat[i] = Number(latText);
    lng[i] = Number(lngText);
    population[i] = Number(populationText) || 0;
  });
  const square = Int32Array.from(names, (_, i) => squareOf(lat[i], lng[i]));
  const order = Int32Array.from(names, (_, i) => i).sort((a, b) => square[a] - square[b]);
  return { names, lat, lng, population, squares: order.map((i) => square[i]), order };
}

let places: Promise<Places | undefined> | undefined;

/** The towns, read once; none if there is no file of them, so that nothing is suggested */
function getPlaces(): Promise<Places | undefined> {
  places ??= load().catch((error: unknown) => {
    console.warn(`No place names to suggest from ${PLACES_FILE}:`, (error as Error).message);
    return undefined;
  });
  return places;
}

/** The first index in sorted `values` that is at least `value` */
function lowerBound(values: Int32Array, value: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function townsNear(places: Places, { at: [lat, lng], reach }: PlaceQuery): Town[] {
  const cos = Math.cos((lat * Math.PI) / 180);
  const kmPerDegree = (EARTH_RADIUS * Math.PI) / 180;
  const latSpan = Math.ceil(reach / kmPerDegree / SQUARE);
  const lngSpan = Math.min(COLUMNS / 2, Math.ceil(reach / (kmPerDegree * Math.max(cos, 0.01)) / SQUARE));
  const centre = squareOf(lat, lng);

  const found: { i: number; score: number }[] = [];
  for (let row = -latSpan; row <= latSpan; row++) {
    // Each row of squares is one run in the sorted list, short of the antimeridian
    const from = lowerBound(places.squares, centre + row * COLUMNS - lngSpan);
    const to = lowerBound(places.squares, centre + row * COLUMNS + lngSpan + 1);
    for (let k = from; k < to; k++) {
      const i = places.order[k];
      const x = (places.lng[i] - lng) * cos;
      const y = places.lat[i] - lat;
      const distance = Math.hypot(x, y) * kmPerDegree;
      if (distance > reach) continue;
      // Nearer and larger is better: a city's centre may be further away than a village's
      found.push({ i, score: distance / Math.max(places.population[i], MIN_POPULATION) });
    }
  }
  return found
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_TOWNS_PER_PLACE)
    .map(({ i }) => ({
      name: places.names[i],
      at: [Math.round(places.lat[i] * 1e4) / 1e4, Math.round(places.lng[i] * 1e4) / 1e4],
    }));
}

/**
 * For each point, the towns within reach that a cluster centred there might be named after, best
 * first.
 */
export async function townsNearAll(queries: readonly PlaceQuery[]): Promise<Town[][]> {
  const loaded = await getPlaces();
  return queries.map((query) => (loaded ? townsNear(loaded, query) : []));
}
