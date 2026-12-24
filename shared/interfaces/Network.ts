/** A way of grouping activities into networks: a name, and the filter they must pass */
export interface NetworkProfile<Filter = Record<string, unknown>> {
  id: string;
  name: string;
  filter: Filter;
}

export interface ClusterName {
  name: string;
  /** When the cluster was first given a name here, in ms: the earliest wins when clusters join */
  created: number;
}

/** Names by profile, then by the activity each is anchored to */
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
  /** Name a cluster in a profile, or, with null, take the name away */
  | { type: 'name'; profile: string; anchor: string; name: ClusterName | null };

/** The most profiles an athlete may keep */
export const MAX_PROFILES = 5;
/** The most characters in the name of a profile or a cluster */
export const MAX_NAME_LENGTH = 100;
/** The most named clusters a profile may keep */
export const MAX_NAMES_PER_PROFILE = 1000;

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
      return true;
    case 'name': {
      const names = data.names[change.profile] ?? {};
      return (
        !change.name || change.anchor in names || Object.keys(names).length < MAX_NAMES_PER_PROFILE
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
    case 'name': {
      if (change.name) {
        (data.names[change.profile] ??= {})[change.anchor] = { ...change.name };
      } else if (data.names[change.profile]) {
        delete data.names[change.profile][change.anchor];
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
    case 'name': {
      const { name } = value;
      if (name !== null && !isObject(name)) throw new TypeError('A name must be an object or null');
      if (name && (typeof name.created !== 'number' || !Number.isFinite(name.created))) {
        throw new TypeError('A creation time must be a number');
      }
      return {
        type: 'name',
        profile: readId(value.profile, 'A profile id'),
        anchor: readId(value.anchor, 'An anchor'),
        name: name && { name: readName(name.name), created: name.created as number },
      };
    }
    default:
      throw new TypeError('A change must be of type profile, deleteProfile or name');
  }
}
