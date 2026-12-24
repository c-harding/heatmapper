import {
  type Activity,
  type ClusterName,
  type ClusterNames,
  type Gear,
  type NetworkChange,
  type NetworkProfile,
  readLatLng,
  readNetworkChange,
  type Route,
  TimeRange,
} from '@strava-heatmapper/shared/interfaces';
import localforage from 'localforage';

import {
  type FilterField,
  type FilterModel,
  readFilterFields,
  readFilterModel,
} from '@/types/FilterModel';

/**
 * localStorage, which can throw on any access when blocked, as in some private windows, and hold
 * anything at all. A failure loses only what it stored, rather than stopping the app from starting.
 */
export function readStored(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch (e) {
    console.warn('Cannot read', key, 'from localStorage', e);
    return undefined;
  }
}

export function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.warn('Cannot write', key, 'to localStorage', e);
  }
}

/** For a stored value that must be a plain object, as arrays and null pass `typeof` */
function asObject<T>(value: unknown): T {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Not an object');
  }
  return value as T;
}

/** A stored JSON value, passed through `read` so that one of the wrong shape counts as corrupt */
function readStoredJson<T>(key: string, read: (value: unknown) => T): T | undefined {
  const json = readStored(key);
  if (json === undefined) return undefined;
  try {
    return read(JSON.parse(json));
  } catch (e) {
    console.warn('Ignoring a corrupt', key, 'in localStorage', e);
    return undefined;
  }
}

export interface StoreMeta {
  version: number;
  user: string;
}

export interface ActivityStore {
  covered: TimeRange[];
  activities: Activity[];
}

export interface RouteStore {
  routes: Route[];
}

const gearStore = localforage.createInstance({
  storeName: 'gear',
});

const activityStore = localforage.createInstance({
  storeName: 'activities',
});

const routeStore = localforage.createInstance({
  storeName: 'routes',
});

/** Beside the caches it describes, so that it is kept or lost with them */
const metaStore = localforage.createInstance({
  storeName: 'meta',
});

/** Per-store write queues, so read-modify-write ops on the same store can't interleave. */
const writeQueues = new WeakMap<LocalForage, Promise<unknown>>();

/**
 * Serialize a read-modify-write against a single store instance. Concurrent calls for the
 * same store run one at a time, in call order; calls for different stores run independently.
 */
function serializeStoreWrite<T>(store: LocalForage, op: () => Promise<T>): Promise<T> {
  const queue = writeQueues.get(store) ?? Promise.resolve();
  const result = queue.then(op);
  writeQueues.set(
    store,
    result.catch(() => undefined),
  ); // keep the chain alive even if op rejects
  return result;
}

export async function saveCachedGear(id: string, gear: Gear) {
  await gearStore.setItem(id, gear);
}

export async function getCachedGear(id: string): Promise<Gear | undefined> {
  const gear = await gearStore.getItem<Gear>(id);
  return gear ?? undefined;
}

export function loadFilterModel() {
  return readStoredJson('filter', (value) =>
    readFilterModel(asObject<Record<string, unknown>>(value)),
  );
}

export function saveFilterModel(filter: FilterModel) {
  writeStored('filter', JSON.stringify(filter));
}

export function loadFilterFields() {
  return readStoredJson('filterFields', (value) => {
    if (!Array.isArray(value)) throw new TypeError('Not an array');
    return readFilterFields(value);
  });
}

export function saveFilterFields(filter: Set<FilterField>) {
  writeStored('filterFields', JSON.stringify(Array.from(filter)));
}

// returns a string to be validated by the consumer
export function loadGroupLevel(): string | undefined {
  return readStored('groupLevel');
}

export function saveGroupLevel(level: string) {
  writeStored('groupLevel', level);
}

export interface StoredDisplayOptions {
  showActivities?: boolean;
}

export function loadDisplayOptions(): StoredDisplayOptions | undefined {
  return readStoredJson('displayOptions', asObject<StoredDisplayOptions>);
}

export function saveDisplayOptions(options: StoredDisplayOptions) {
  writeStored('displayOptions', JSON.stringify(options));
}

export type StoredNetworkProfile = NetworkProfile<FilterModel>;

export interface StoredNetworkProfiles {
  profiles: StoredNetworkProfile[];
  active?: string;
  /** The profiles the server had when last asked */
  saved?: string[];
}

export function readNetworkProfile(value: unknown): StoredNetworkProfile {
  const { id, name, filter } = asObject<Record<string, unknown>>(value);
  if (typeof id !== 'string' || typeof name !== 'string') throw new TypeError('Not a profile');
  return { id, name, filter: readFilterModel(asObject(filter ?? {})) };
}

export function loadNetworkProfiles(): StoredNetworkProfiles | undefined {
  return readStoredJson('networkProfiles', (value) => {
    const { profiles, active, saved } = asObject<Record<string, unknown>>(value);
    if (!Array.isArray(profiles)) throw new TypeError('Not an array');
    return {
      profiles: profiles.map(readNetworkProfile),
      active: typeof active === 'string' ? active : undefined,
      saved: Array.isArray(saved)
        ? saved.filter((id): id is string => typeof id === 'string')
        : undefined,
    };
  });
}

export function saveNetworkProfiles(profiles: StoredNetworkProfiles) {
  writeStored('networkProfiles', JSON.stringify(profiles));
}

export function readClusterNames(value: unknown): ClusterNames {
  return Object.fromEntries(
    Object.entries(asObject<Record<string, unknown>>(value)).map(([profile, names]) => [
      profile,
      Object.fromEntries(
        Object.entries(asObject<Record<string, unknown>>(names)).flatMap(
          ([key, value]): [string, ClusterName][] => {
            const stored = value as Partial<Record<keyof ClusterName, unknown>> | null;
            // One that is not a name is dropped, rather than taking the others with it
            if (typeof stored?.name !== 'string' || typeof stored.created !== 'number') return [];
            try {
              return [
                [key, { name: stored.name, created: stored.created, at: readLatLng(stored.at) }],
              ];
            } catch {
              return [];
            }
          },
        ),
      ),
    ]),
  );
}

export function loadClusterNames(): ClusterNames | undefined {
  return readStoredJson('clusterNames', readClusterNames);
}

export function saveClusterNames(names: ClusterNames) {
  writeStored('clusterNames', JSON.stringify(names));
}

/** Towns suggested as names, by the rounded point asked about, or null where there was none */
export type StoredNetworkChange = NetworkChange<FilterModel>;

/**
 * The changes to profiles and names not yet sent to the server. None stored, rather than an empty
 * list, means this browser has never kept track of them.
 */
export function loadNetworkChanges(): StoredNetworkChange[] | undefined {
  return readStoredJson('networkChanges', (value) => {
    if (!Array.isArray(value)) throw new TypeError('Not an array');
    return value.flatMap((item): StoredNetworkChange[] => {
      try {
        const change = readNetworkChange(item);
        return [
          change.type === 'profile'
            ? { ...change, profile: readNetworkProfile(change.profile) }
            : change,
        ];
      } catch {
        // One that is not a change is dropped, rather than taking the others with it
        return [];
      }
    });
  });
}

export function saveNetworkChanges(changes: readonly StoredNetworkChange[]) {
  writeStored('networkChanges', JSON.stringify(changes));
}

export async function getStoreMeta(): Promise<StoreMeta> {
  let cache: Partial<StoreMeta> | null = null;
  try {
    cache = await metaStore.getItem<Partial<StoreMeta>>('meta');
  } catch (e) {
    console.warn('Cannot read the cache meta', e);
  }
  return {
    version: typeof cache?.version === 'number' ? cache.version : 0,
    user: typeof cache?.user === 'string' ? cache.user : '',
  };
}

export async function getActivityStore(): Promise<ActivityStore> {
  const cache = (await activityStore.getItem<Partial<ActivityStore>>('activities')) ?? undefined;
  return {
    covered: cache?.covered ?? [],
    activities: cache?.activities ?? [],
  };
}

async function setActivityStore(covered: TimeRange[], activities: Activity[]) {
  await activityStore.setItem<ActivityStore>('activities', { covered, activities });
}

export async function getRouteStore(): Promise<RouteStore> {
  const cache = (await routeStore.getItem<Partial<RouteStore>>('routes')) ?? undefined;
  return {
    routes: cache?.routes ?? [],
  };
}

export async function resetStore(version: number, user: string) {
  try {
    // Remove legacy localStorage items
    localStorage.removeItem('activities');
    localStorage.removeItem('routes');
    localStorage.removeItem('meta');
    Object.keys(localStorage)
      .filter((key) => key.startsWith('gear:') || key.startsWith('map:'))
      .forEach((key) => localStorage.removeItem(key));
  } catch (e) {
    console.warn('Cannot remove legacy items from localStorage', e);
  }
  await Promise.all([
    gearStore.clear(),
    serializeStoreWrite(activityStore, () => activityStore.clear()),
    serializeStoreWrite(routeStore, () => routeStore.clear()),
  ]);
  // Last, so that a reset cut short is done again on the next load
  await metaStore.setItem<StoreMeta>('meta', { version, user });
}

export async function getCachedActivities(): Promise<Activity[]> {
  const store = await getActivityStore();
  return store.activities;
}

export async function getCachedRoutes(): Promise<Route[]> {
  const store = await getRouteStore();
  return store.routes;
}

export function appendCachedActivities(activities: Activity[], end: number, start?: number) {
  return serializeStoreWrite(activityStore, async () => {
    const existingStore = await getActivityStore();
    const ids = new Set(activities.map((activity) => activity.id));
    const newStore: ActivityStore = {
      covered: TimeRange.merge(existingStore.covered.concat({ start, end })),
      activities: existingStore.activities
        .filter((existingActivity) => !ids.has(existingActivity.id))
        .concat(activities)
        .sort((a, b) => b.date - a.date),
    };
    await setActivityStore(newStore.covered, newStore.activities);
  });
}

export function appendCachedRoutes(routes: Route[]) {
  return serializeStoreWrite(routeStore, async () => {
    const existingStore = await getRouteStore();
    const ids = new Set(routes.map((route) => route.id));
    const newStore: RouteStore = {
      routes: existingStore.routes
        .filter((existingRoute) => !ids.has(existingRoute.id))
        .concat(routes)
        .sort((a, b) => b.date - a.date),
    };
    await routeStore.setItem('routes', newStore);
  });
}

export function clearCachedActivities(start?: Date, end?: Date) {
  return serializeStoreWrite(activityStore, async () => {
    const store = await getActivityStore();
    if (!start && !end) {
      store.activities = [];
      store.covered = [];
    } else {
      const timeRange: TimeRange = {
        start: start && start.getTime() / 1000,
        end: end && end.getTime() / 1000,
      };
      store.activities = store.activities.filter(
        // activity.date is in milliseconds; TimeRange works in seconds.
        (activity) => !TimeRange.includes([timeRange], activity.date / 1000),
      );
      store.covered = TimeRange.subtract(store.covered, [timeRange]);
    }
    await setActivityStore(store.covered, store.activities);
  });
}

export function clearCachedRoutes() {
  return serializeStoreWrite(routeStore, () => routeStore.clear());
}

export async function getCachedGears(ids: string[]) {
  const notCached: string[] = [];

  const cached: Record<string, Gear> = {};
  for (const id of ids) {
    const fromCache = await getCachedGear(id);
    if (fromCache) cached[id] = fromCache;
    else notCached.push(id);
  }
  return { cached, notCached };
}
