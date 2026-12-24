import polyline from '@mapbox/polyline';
import {
  MOCK_ACTIVITY_TYPES,
  MOCK_NOW,
  MOCK_OLDEST_ACTIVITY,
  STRAVA_BROWSER_BASE_URL,
} from '@strava-heatmapper/shared/config/dotenv';
import { routeTypeMap, type SportType } from '@strava-heatmapper/shared/interfaces';

import {
  type DetailedGear,
  type LatLng,
  type SummaryActivity,
  type SummaryAthlete,
  type SummaryRoute,
} from '../strava/model';

const DAY = 24 * 60 * 60 * 1000;

/** Activities start at this hour, UTC */
const MOCK_START_HOUR = 7;

/** Munich, where the first athlete's activities are */
const CENTRE: LatLng = [48.137, 11.575];

/** London, where the other athlete's are, so that they are easy to tell apart on the map */
const OTHER_CENTRE: LatLng = [51.507, -0.128];

/** Each athlete's time zone, as Strava names it: the offset in it is the zone's standard one */
const ZONES = ['(GMT+01:00) Europe/Berlin', '(GMT+00:00) Europe/London'];

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const BIKE_TYPES = new Set<string>([
  'Ride',
  'MountainBikeRide',
  'GravelRide',
  'EBikeRide',
  'EMountainBikeRide',
  'VirtualRide',
  'Velomobile',
  'Handcycle',
]);
const FOOT_TYPES = new Set<string>(['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike', 'Snowshoe']);

/** Typical speeds in metres per second, and loop radii in metres */
const SPEEDS: Record<string, number> = {
  Ride: 7,
  MountainBikeRide: 5,
  GravelRide: 6,
  Run: 3,
  TrailRun: 2.5,
  Walk: 1.4,
};
const RADII: Record<string, number> = { Ride: 6000, MountainBikeRide: 3000, GravelRide: 5000, Run: 2000, Walk: 800 };

const DEVICES = ['Garmin Edge 530', 'Garmin Forerunner 255', 'Wahoo ELEMNT BOLT', 'Strava App'];

/**
 * Above 2^54, where a number holds only every fourth integer: an ID read from `id` rather than
 * `id_str` comes out wrong, and neighbouring ones collide
 */
const ID_BASE = 2n ** 54n;

/** An ID as Strava sends it: exact in `id_str`, and in `id` as a client parsing JSON reads it */
function largeId(n: number): { id: number; id_str: string } {
  const idStr = String(ID_BASE + BigInt(n));
  return { id: Number(idStr), id_str: idStr };
}

export const ATHLETE: SummaryAthlete = {
  ...largeId(1),
  resource_state: 2,
  firstname: 'Mock',
  lastname: 'Athlete',
  profile_medium: `${STRAVA_BROWSER_BASE_URL}/avatar.svg`,
  profile: `${STRAVA_BROWSER_BASE_URL}/avatar.svg`,
  city: 'Munich',
  state: 'Bavaria',
  country: 'Germany',
  sex: 'F',
  premium: false,
  summit: false,
  created_at: '2015-01-01T00:00:00Z',
  updated_at: '2015-01-01T00:00:00Z',
};

/** Who can sign in to the mock, numbered from 1: the first is the default, and a test can choose another */
export const ATHLETES: SummaryAthlete[] = [
  ATHLETE,
  {
    ...ATHLETE,
    ...largeId(2),
    firstname: 'Other',
    lastname: 'Athlete',
    city: 'London',
    state: 'England',
    country: 'United Kingdom',
  },
  {
    ...ATHLETE,
    ...largeId(3),
    firstname: 'Mountain',
    lastname: 'Athlete',
    city: 'Garmisch-Partenkirchen',
  },
];

/** The mountain athlete's summit, with no town near it, and the towns below it, busiest first */
const SUMMIT: LatLng = [47.4211, 10.9853];
const VALLEY_TOWNS: LatLng[] = [
  [47.4921, 11.0958],
  [47.4423, 11.2617],
];

/** An athlete by their number in the mock, from 1 */
export const athleteNumbered = (n: number): SummaryAthlete | undefined => ATHLETES[n - 1];

/** A pseudo-random generator, so that the same seed always draws the same path */
function random(seed: number) {
  let state = seed % 2147483647 || 1;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function distanceBetween([lat1, lng1]: LatLng, [lat2, lng2]: LatLng): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

/** A wobbly loop near a centre, with its length in metres */
function loop(seed: number, type: string, around = CENTRE) {
  const next = random(seed);
  const radius = (RADII[type] ?? 1500) * (0.6 + next() * 0.8);
  const metresPerDegree = 111320;
  const centre: LatLng = [
    around[0] + ((next() - 0.5) * 20000) / metresPerDegree,
    around[1] + ((next() - 0.5) * 30000) / (metresPerDegree * Math.cos((around[0] * Math.PI) / 180)),
  ];
  const points: LatLng[] = [];
  const count = 40;
  for (let i = 0; i <= count; i += 1) {
    const angle = (i / count) * 2 * Math.PI;
    const wobble = radius * (0.85 + next() * 0.3);
    points.push([
      centre[0] + (Math.sin(angle) * wobble) / metresPerDegree,
      centre[1] + (Math.cos(angle) * wobble) / (metresPerDegree * Math.cos((centre[0] * Math.PI) / 180)),
    ]);
  }
  points[count] = points[0];
  const distance = points.slice(1).reduce((sum, point, i) => sum + distanceBetween(points[i], point), 0);
  return { map: polyline.encode(points), points, distance };
}

/** A loop that starts and ends at a point, so that every one there meets */
function loopFrom(seed: number, from: LatLng) {
  const next = random(seed);
  const metresPerDegree = 111320;
  const radius = 500 + next() * 500;
  const heading = next() * 2 * Math.PI;
  const lngScale = metresPerDegree * Math.cos((from[0] * Math.PI) / 180);
  const count = 40;
  const points = Array.from({ length: count + 1 }, (_, i): LatLng => {
    const angle = heading + Math.PI + (i / count) * 2 * Math.PI;
    return [
      from[0] + (radius * (Math.sin(heading) + Math.sin(angle))) / metresPerDegree,
      from[1] + (radius * (Math.cos(heading) + Math.cos(angle))) / lngScale,
    ];
  });
  return { map: polyline.encode(points), points, distance: 2 * Math.PI * radius };
}

/**
 * The mountain athlete's day: half from the summit, then fewer from each town below it, every tenth
 * day a walk from the summit through the towns, which joins them all
 */
function mountainPath(day: number, seed: number) {
  const slot = day % 10;
  if (slot === 0) {
    const points = [SUMMIT, ...VALLEY_TOWNS];
    const distance = points.slice(1).reduce((sum, point, i) => sum + distanceBetween(points[i], point), 0);
    return { map: polyline.encode(points), points, distance };
  }
  if (slot <= 5) return loopFrom(seed, SUMMIT);
  return loopFrom(seed, VALLEY_TOWNS[slot <= 8 ? 0 : 1]);
}

/** The gear an activity of this type, on this weekday (0 is Monday), would use */
function gearFor(type: string, weekday: number): string | undefined {
  if (BIKE_TYPES.has(type)) return `b${weekday + 1}`;
  if (FOOT_TYPES.has(type)) return `g${weekday + 1}`;
  return undefined;
}

/** The mock's present: MOCK_NOW when set, so that a run sees the same days throughout */
const mockNow = () => MOCK_NOW ?? Date.now();

function oldestDay(now: number): number {
  const oldest = MOCK_OLDEST_ACTIVITY ? Date.parse(MOCK_OLDEST_ACTIVITY) : NaN;
  return Math.floor((Number.isNaN(oldest) ? now - 365 * DAY : oldest) / DAY);
}

function activityOn(day: number, athlete: number): SummaryActivity {
  // Two hours later for each further athlete
  const start = day * DAY + (MOCK_START_HOUR + 2 * (athlete - 1)) * 60 * 60 * 1000;
  const seconds = start / 1000;
  const type = MOCK_ACTIVITY_TYPES[(day + athlete - 1) % MOCK_ACTIVITY_TYPES.length];
  // The epoch was a Thursday
  const weekday = (day + 3) % 7;
  const { map, points, distance } =
    athlete === 3 ? mountainPath(day, seconds) : loop(seconds, type, athlete === 1 ? CENTRE : OTHER_CENTRE);
  const movingTime = Math.round(distance / (SPEEDS[type] ?? 2));
  const next = random(seconds + 1);
  const elevLow = 500 + Math.round(next() * 50);
  const elevHigh = elevLow + Math.round(next() * 150);
  const isoStart = new Date(start).toISOString().replace(/\.\d+Z$/, 'Z');
  const timezone = ZONES[athlete - 1] ?? ZONES[0];
  // Strava gives the local time with a Z, as if it were UTC
  const localStart = `${Temporal.Instant.from(isoStart)
    .toZonedDateTimeISO(timezone.split(' ')[1])
    .toPlainDateTime()
    .toString({ smallestUnit: 'second' })}Z`;
  return {
    // A million days apart, so that two athletes' activities never share an ID
    ...largeId((athlete - 1) * 1_000_000 + day),
    external_id: `mock-${seconds}`,
    upload_id: seconds,
    upload_id_str: String(seconds),
    athlete: { id: (athleteNumbered(athlete) ?? ATHLETE).id },
    name: `${WEEKDAYS[weekday]} ${type.toLowerCase()}`,
    distance,
    moving_time: movingTime,
    elapsed_time: Math.round(movingTime * 1.1),
    total_elevation_gain: elevHigh - elevLow,
    elev_high: elevHigh,
    elev_low: elevLow,
    sport_type: type as SportType,
    start_date: isoStart,
    start_date_local: localStart,
    timezone,
    start_latlng: points[0],
    end_latlng: points[points.length - 1],
    achievement_count: 0,
    kudos_count: day % 5,
    comment_count: 0,
    athlete_count: 1,
    photo_count: 0,
    total_photo_count: 0,
    map: { summary_polyline: map },
    device_name: DEVICES[day % DEVICES.length],
    trainer: false,
    commute: weekday < 5 && type === 'Ride',
    manual: false,
    private: day % 10 === 0,
    flagged: false,
    workout_type: 0,
    average_speed: distance / movingTime,
    max_speed: (distance / movingTime) * 1.5,
    has_kudoed: false,
    hide_from_home: false,
    gear_id: gearFor(type, weekday)!,
    kilojoules: 0,
    average_watts: 0,
    device_watts: false,
    max_watts: 0,
    weighted_average_watts: 0,
    has_heartrate: false,
  };
}

/** One activity a day from the oldest day to today, newest first, as Strava sorts by start date */
export function allActivities(now = mockNow(), athlete = 1): SummaryActivity[] {
  const activities: SummaryActivity[] = [];
  for (let day = Math.floor(now / DAY); day >= oldestDay(now); day -= 1) {
    const activity = activityOn(day, athlete);
    if (Date.parse(activity.start_date) <= now) activities.push(activity);
  }
  return activities;
}

const routeTypes = new Map(
  Object.entries(routeTypeMap).map(([routeType, sportType]) => [sportType as string, Number(routeType)]),
);

/** Ten routes for each configured type that can be a route */
export function allRoutes(): SummaryRoute[] {
  const types = [...new Set(MOCK_ACTIVITY_TYPES)].filter((type) => routeTypes.has(type));
  return types.flatMap((type, typeIndex) =>
    Array.from({ length: 10 }, (_, n): SummaryRoute => {
      const seed = 1000 + typeIndex * 100 + n;
      const { map, distance } = loop(seed * 7919, type);
      return {
        ...largeId(seed),
        name: `${type} route ${n + 1}`,
        distance,
        elevation_gain: Math.round(random(seed)() * 300),
        map: { summary_polyline: map },
        private: n % 4 === 1,
        starred: n % 3 === 0,
        type: routeTypes.get(type) as SummaryRoute['type'],
        sub_type: 1,
        athlete: ATHLETE,
        created_at: new Date(Date.UTC(2024, 0, 1 + typeIndex * 10 + n)).toISOString(),
      };
    }),
  );
}

/** A bike and a pair of shoes for each weekday, with their distances from the activities */
export function allGear(now = mockNow()): DetailedGear[] {
  const distances = new Map<string, number>();
  for (const { gear_id: gear, distance } of allActivities(now)) {
    if (gear) distances.set(gear, (distances.get(gear) ?? 0) + distance);
  }
  return WEEKDAYS.flatMap((weekday, i): DetailedGear[] => [
    {
      id: `b${i + 1}`,
      primary: i === 0,
      name: `${weekday} bike`,
      distance: distances.get(`b${i + 1}`) ?? 0,
      brand_name: 'Mock',
      model_name: `Bike ${i + 1}`,
      frame_type: 3,
      description: `Ridden on ${weekday}s`,
    },
    {
      id: `g${i + 1}`,
      primary: false,
      name: `${weekday} shoes`,
      distance: distances.get(`g${i + 1}`) ?? 0,
      brand_name: 'Mock',
      model_name: `Shoes ${i + 1}`,
      description: `Worn on ${weekday}s`,
    },
  ]);
}
