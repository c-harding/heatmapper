/** A way of grouping activities into networks: a name, and the filter they must pass */
export interface NetworkProfile<Filter = Record<string, unknown>> {
  id: string;
  name: string;
  filter: Filter;
}

/** A point as latitude and longitude, in degrees */
export type LatLng = [lat: number, lng: number];

export interface ClusterName {
  name: string;
  /** When the cluster was first given a name here, in ms: the earliest wins when clusters join */
  created: number;
  /** The cluster's centre when it was named: the name goes to the cluster that passes near it */
  at: LatLng;
}

/** Names by profile, then by a key of their own */
export type ClusterNames = Record<string, Record<string, ClusterName>>;

/** An athlete's profiles and cluster names, as the server keeps them */
export interface NetworkData<Filter = Record<string, unknown>> {
  profiles: NetworkProfile<Filter>[];
  names: ClusterNames;
}

/** One edit to an athlete's network data */
export type NetworkChange<Filter = Record<string, unknown>> =
  /** Add a profile, or replace the one with its id */
  | { type: 'profile'; profile: NetworkProfile<Filter> }
  /** Remove a profile and its names */
  | { type: 'deleteProfile'; id: string }
  /** Take away every name in a profile */
  | { type: 'clearNames'; profile: string }
  /** Name a cluster in a profile, or, with null, take the name away */
  | { type: 'name'; profile: string; key: string; name: ClusterName | null };

/** The most profiles an athlete may keep */
export const MAX_PROFILES = 5;
/** The most characters in the name of a profile or a cluster */
export const MAX_NAME_LENGTH = 100;
/** The most named clusters a profile may keep */
export const MAX_NAMES_PER_PROFILE = 1000;
/** The most points whose names are asked for at once */
export const MAX_PLACES_PER_REQUEST = 200;
/** The furthest a town may be from a point for its name to be suggested, in km */
export const MAX_PLACE_REACH = 15;

/** The most towns offered for one point, best first */
export const MAX_TOWNS_PER_PLACE = 5;

/** A town a cluster might be named after */
export interface Town {
  name: string;
  at: LatLng;
}

/** A point to suggest a name for, from the towns within `reach` km of it */
export interface PlaceQuery {
  at: LatLng;
  reach: number;
}

/** Whether a change keeps the data within its limits, as one that adds nothing always does. */
export function withinNetworkLimits<Filter>(
  data: NetworkData<Filter>,
  change: NetworkChange<Filter>,
): boolean {
  switch (change.type) {
    case 'profile':
      return (
        data.profiles.length < MAX_PROFILES ||
        data.profiles.some(({ id }) => id === change.profile.id)
      );
    case 'deleteProfile':
    case 'clearNames':
      return true;
    case 'name': {
      const names = data.names[change.profile] ?? {};
      return (
        !change.name || change.key in names || Object.keys(names).length < MAX_NAMES_PER_PROFILE
      );
    }
  }
}

/** Applies a change to the data in place. */
export function applyNetworkChange<Filter>(
  data: NetworkData<Filter>,
  change: NetworkChange<Filter>,
): void {
  switch (change.type) {
    case 'profile': {
      const index = data.profiles.findIndex(({ id }) => id === change.profile.id);
      if (index === -1) data.profiles.push(change.profile);
      else data.profiles[index] = change.profile;
      break;
    }
    case 'deleteProfile': {
      const index = data.profiles.findIndex(({ id }) => id === change.id);
      if (index !== -1) data.profiles.splice(index, 1);
      delete data.names[change.id];
      break;
    }
    case 'clearNames':
      delete data.names[change.profile];
      break;
    case 'name': {
      if (change.name) {
        (data.names[change.profile] ??= {})[change.key] = {
          ...change.name,
          at: [...change.name.at],
        };
      } else if (data.names[change.profile]) {
        delete data.names[change.profile][change.key];
        if (!Object.keys(data.names[change.profile]).length) delete data.names[change.profile];
      }
      break;
    }
  }
}

const MAX_ID_LENGTH = 64;
const MAX_FILTER_LENGTH = 4096;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value || value.length > MAX_ID_LENGTH) {
    throw new TypeError(`${what} must be a string of at most ${MAX_ID_LENGTH} characters`);
  }
  return value;
}

function readName(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_NAME_LENGTH) {
    throw new TypeError(`A name must be a string of at most ${MAX_NAME_LENGTH} characters`);
  }
  return value;
}

/** Checks that a value is a point, throwing a TypeError if not. */
export function readLatLng(value: unknown): LatLng {
  const [lat, lng] = Array.isArray(value) && value.length === 2 ? (value as unknown[]) : [];
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !(Math.abs(lat) <= 90) ||
    !(Math.abs(lng) <= 180)
  ) {
    throw new TypeError('A point must be a latitude and longitude, in degrees');
  }
  return [lat, lng];
}

/** Checks that a value is a place query, throwing a TypeError if not. */
export function readPlaceQuery(value: unknown): PlaceQuery {
  if (!isObject(value)) throw new TypeError('A place must be an object');
  const { reach } = value;
  if (typeof reach !== 'number' || !(reach >= 0 && reach <= MAX_PLACE_REACH)) {
    throw new TypeError(`A reach must be a number of km up to ${MAX_PLACE_REACH}`);
  }
  return { at: readLatLng(value.at), reach };
}

/** Checks that a value sent as a change is one, throwing a TypeError if not. */
export function readNetworkChange(value: unknown): NetworkChange {
  if (!isObject(value)) throw new TypeError('A change must be an object');
  switch (value.type) {
    case 'profile': {
      const profile = value.profile;
      if (!isObject(profile)) throw new TypeError('A profile must be an object');
      const { filter } = profile;
      if (!isObject(filter) || JSON.stringify(filter).length > MAX_FILTER_LENGTH) {
        throw new TypeError(
          `A filter must be an object of at most ${MAX_FILTER_LENGTH} characters`,
        );
      }
      return {
        type: 'profile',
        profile: { id: readId(profile.id, 'A profile id'), name: readName(profile.name), filter },
      };
    }
    case 'deleteProfile':
      return { type: 'deleteProfile', id: readId(value.id, 'A profile id') };
    case 'clearNames':
      return { type: 'clearNames', profile: readId(value.profile, 'A profile id') };
    case 'name': {
      const { name } = value;
      if (name !== null && !isObject(name)) throw new TypeError('A name must be an object or null');
      if (name && (typeof name.created !== 'number' || !Number.isFinite(name.created))) {
        throw new TypeError('A creation time must be a number');
      }
      return {
        type: 'name',
        profile: readId(value.profile, 'A profile id'),
        key: readId(value.key, 'A name key'),
        name: name && {
          name: readName(name.name),
          created: name.created as number,
          at: readLatLng(name.at),
        },
      };
    }
    default:
      throw new TypeError('A change must be of type profile, deleteProfile, clearNames or name');
  }
}
