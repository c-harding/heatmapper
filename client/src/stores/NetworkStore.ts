import {
  type Activity,
  applyNetworkChange,
  type ClusterName,
  type ClusterNames,
  type LatLng,
  MAX_NAMES_PER_PROFILE,
  MAX_PLACES_PER_REQUEST,
  MAX_PROFILES,
  type NetworkData,
  type PlaceQuery,
  type Town,
  withinNetworkLimits,
} from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { allFilterFields, type FilterModel, makeMapItemFilter } from '@/types/FilterModel';
import { type ClusterPlace } from '@/utils/network/cluster';
import {
  clusterInWorker,
  countriesInWorker,
  nearestInWorker,
  placesInWorker,
  SupersededError,
} from '@/utils/network/clusterInWorker';
import { combineStats } from '@/utils/stats';
import {
  loadClusterNames,
  loadNetworkChanges,
  loadNetworkProfiles,
  readClusterNames,
  readNetworkProfile,
  saveClusterNames,
  saveNetworkChanges,
  saveNetworkProfiles,
  type StoredNetworkChange,
  type StoredNetworkProfile,
} from '@/utils/storage';

import { type MapItemGroup, useActivityStore } from './ActivityStore';
import { useUserStore } from './UserStore';

export type NetworkProfile = StoredNetworkProfile;

export interface ClusterAlias {
  /** The key the name is kept under */
  key: string;
  name: string;
}

export interface NetworkCluster extends MapItemGroup {
  /** The oldest activity, which tells clusters apart in a list; none for the disconnected */
  id?: string;
  /** Its place among the groups of the clustering it came from; none for the disconnected */
  group?: number;
  /** The name shown, and the key it is kept under */
  name?: ClusterAlias;
  /** For one with no name, the town it is centred on, as a name it might be given */
  suggestion?: Suggestion;
  /** The towns at each of its centres, its own first, to offer when it is named */
  suggestions: readonly Suggestion[];
  /** For one with neither a name nor a suggestion, the countries it is in, by ISO code */
  countries: readonly string[];
  /** Names of clusters that have since joined this one */
  alsoNamed: ClusterAlias[];
  /** Whether this gathers the activities that connect to nothing */
  disconnected: boolean;
}

export interface Suggestion {
  name: string;
  /** The centre the town is at, which the name is kept at if taken */
  at: LatLng;
  /** How many of the cluster's activities are around that centre */
  activities: number;
}

interface ClusterResult {
  profile: string;
  activities: readonly Activity[];
  groups: readonly string[][];
  /** The group each name belongs to, by its key */
  placed: Readonly<Record<string, number>>;
  /** The names looked for, placed or not */
  looked: ReadonlySet<string>;
}

/** How long to wait for more activities while they are loading, before clustering again */
const LOADING_DEBOUNCE_MS = 1000;

/** How long to wait for more changes before sending them to the server */
const SYNC_DEBOUNCE_MS = 300;

/** The most changes sent to the server at once */
const SYNC_BATCH = 200;

const makeProfile = (name: string, filter: NetworkProfile['filter'] = {}): NetworkProfile => ({
  id: crypto.randomUUID(),
  name,
  filter,
});

export const useNetworkStore = defineStore('network', () => {
  const activityStore = useActivityStore();
  const userStore = useUserStore();

  /** Whether the network page is showing, which is the only time clustering runs */
  const active = ref(false);

  const stored = loadNetworkProfiles();
  const profiles = ref<NetworkProfile[]>(
    stored?.profiles.length ? stored.profiles : [makeProfile('All activities')],
  );
  const activeProfileId = ref(stored?.active);
  const activeProfile = computed(
    () =>
      profiles.value.find((profile) => profile.id === activeProfileId.value) ?? profiles.value[0],
  );
  /** The profiles the server had when last asked; the others stay here until they are used */
  const saved = ref<string[]>(stored?.saved ?? []);
  watch(
    [profiles, activeProfile, saved],
    () =>
      saveNetworkProfiles({
        profiles: profiles.value,
        active: activeProfile.value.id,
        saved: saved.value,
      }),
    // At once, so that the profile made on a first visit keeps its id, and its names with it
    { deep: true, immediate: true },
  );

  const names = ref<ClusterNames>(loadClusterNames() ?? {});
  watch(names, () => saveClusterNames(names.value), { deep: true });

  const data = (): NetworkData<FilterModel> => ({ profiles: profiles.value, names: names.value });

  /** The changes not yet on the server */
  const pending = ref<StoredNetworkChange[]>(loadNetworkChanges() ?? []);
  watch(pending, () => saveNetworkChanges(pending.value), { deep: true, immediate: true });

  let syncing = false;
  let syncAgain = false;

  /**
   * Sends the changes not yet on the server, and takes on what the server has, with any changes
   * made in the meantime on top. Without a session or a connection, they wait for the next try.
   */
  async function sync() {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    try {
      do {
        syncAgain = false;
        const sending = pending.value.slice(0, SYNC_BATCH);
        const response = await fetch(
          '/api/network',
          sending.length
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ changes: sending }),
              }
            : undefined,
        ).catch(() => undefined);
        if (!response?.ok) {
          if (response && response.status !== 401) {
            console.error('Could not sync networks', response.status, await response.text());
          }
          // Refused as they are, they would be refused again
          if (response?.status === 400) {
            pending.value.splice(0, sending.length);
            syncAgain = true;
            continue;
          }
          return;
        }
        const body = (await response.json()) as Record<string, unknown>;
        const server = {
          profiles: (body.profiles as unknown[]).map(readNetworkProfile),
          names: readClusterNames(body.names),
        };
        pending.value.splice(0, sending.length);
        saved.value = server.profiles.map(({ id }) => id);
        // With none kept there yet, this browser's stay as they are
        if (server.profiles.length) profiles.value = server.profiles;
        names.value = server.names;
        for (const change of pending.value) {
          if (withinNetworkLimits(data(), change)) applyNetworkChange(data(), change);
        }
        if (pending.value.length) syncAgain = true;
      } while (syncAgain);
    } catch (cause) {
      console.error('Could not sync networks', cause);
    } finally {
      syncing = false;
    }
  }

  let syncTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether a profile is neither on the server nor on its way there */
  const unsaved = (id: string) =>
    !saved.value.includes(id) &&
    !pending.value.some((change) => change.type === 'profile' && change.profile.id === id);

  /**
   * Makes a change here, and sends it to the server shortly, unless it goes past a limit. A profile
   * goes with the first name given in it, and one that never went needs no deleting there.
   */
  function change(made: StoredNetworkChange) {
    if (!withinNetworkLimits(data(), made)) return;
    if (
      (made.type === 'deleteProfile' && unsaved(made.id)) ||
      (made.type === 'clearNames' && unsaved(made.profile))
    ) {
      applyNetworkChange(data(), made);
      return;
    }
    if (made.type === 'name' && made.name && unsaved(made.profile)) {
      const profile = profiles.value.find(({ id }) => id === made.profile);
      if (profile) pending.value.push({ type: 'profile', profile });
    }
    applyNetworkChange(data(), made);
    pending.value.push(made);
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => void sync(), SYNC_DEBOUNCE_MS);
  }

  // On opening the page, signing in, and coming back to the window, for changes made elsewhere
  watch(
    [active, () => userStore.user?.id],
    ([isActive]) => {
      if (isActive) void sync();
    },
    { immediate: true },
  );
  window.addEventListener('focus', () => {
    if (active.value) void sync();
  });

  /** The activities the active profile takes in, as far as they are loaded */
  const activities = computed<readonly Activity[]>(() => {
    const filter = makeMapItemFilter(activeProfile.value.filter, allFilterFields);
    const withLines = activityStore.allActivities.filter((activity) => activity.map);
    return filter ? withLines.filter(filter) : withLines;
  });

  const result = shallowRef<ClusterResult>({
    profile: '',
    activities: [],
    groups: [],
    placed: {},
    looked: new Set(),
  });
  const clustering = ref(false);
  const error = ref<string>();

  async function cluster(profile: string, list: readonly Activity[]) {
    // Plain copies, as the worker cannot take reactive ones
    const named = Object.entries(names.value[profile] ?? {}).map(([key, { at }]) => ({
      key,
      at: [at[0], at[1]] as LatLng,
    }));
    try {
      const { groups, placed } = await clusterInWorker(list, named);
      result.value = {
        profile,
        activities: list,
        groups,
        placed,
        looked: new Set(named.map(({ key }) => key)),
      };
      error.value = undefined;
    } catch (cause) {
      if (cause instanceof SupersededError) return;
      console.error('Clustering failed', cause);
      error.value = 'The activities could not be grouped';
    }
    clustering.value = false;
  }

  /** Names of the active profile not yet looked for, as when they come from another browser */
  const unlooked = computed(() =>
    Object.keys(names.value[activeProfile.value.id] ?? {})
      .filter((key) => !result.value.looked.has(key))
      .join('\n'),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    [active, activities, unlooked],
    ([isActive, list]) => {
      clearTimeout(timer);
      if (!isActive) return;
      clustering.value = true;
      const profile = activeProfile.value.id;
      timer = setTimeout(
        () => cluster(profile, list),
        activityStore.loading ? LOADING_DEBOUNCE_MS : 0,
      );
    },
    { immediate: true },
  );

  /** Suggested names, by profile and cluster */
  const suggestions = shallowRef<Readonly<Record<string, readonly Suggestion[]>>>({});
  const suggestionKey = (profile: string, id: string) => `${profile}:${id}`;

  /** For clusters with neither a name nor a suggestion, the countries they are in, by the same key */
  const countries = shallowRef<Readonly<Record<string, readonly string[]>>>({});

  /** The clusters of the last result, largest first, then the activities that connect to none */
  const clusters = computed<readonly NetworkCluster[]>(() => {
    const { profile, activities: list, groups, placed } = result.value;
    const byId = new Map(list.map((activity) => [activity.id, activity]));
    const profileNames = names.value[profile] ?? {};

    const namesByGroup = new Map<number, (ClusterAlias & { created: number })[]>();
    for (const [key, group] of Object.entries(placed)) {
      const entry = profileNames[key];
      if (!entry) continue;
      const list = namesByGroup.get(group) ?? [];
      list.push({ key, name: entry.name, created: entry.created });
      namesByGroup.set(group, list);
    }

    const newestFirst = (ids: readonly string[]) =>
      ids
        .map((id) => byId.get(id))
        .filter((activity) => !!activity)
        .sort((a, b) => b.date - a.date);

    const found: NetworkCluster[] = [];
    const alone: string[] = [];
    groups.forEach((group, index) => {
      if (group.length === 1) {
        alone.push(group[0]);
        return;
      }
      const items = newestFirst(group);
      const oldest = items[items.length - 1];
      const [name, ...alsoNamed] = (namesByGroup.get(index) ?? [])
        .sort((a, b) => a.created - b.created || a.key.localeCompare(b.key))
        .map(({ key, name }) => ({ key, name }));
      found.push({
        items,
        stats: combineStats(items),
        date: name?.name ?? 'Unnamed',
        id: oldest.id,
        group: index,
        name,
        suggestion: name ? undefined : suggestions.value[suggestionKey(profile, oldest.id)]?.[0],
        suggestions: suggestions.value[suggestionKey(profile, oldest.id)] ?? [],
        countries: countries.value[suggestionKey(profile, oldest.id)] ?? [],
        alsoNamed,
        disconnected: false,
      });
    });

    if (alone.length) {
      const items = newestFirst(alone);
      found.push({
        items,
        stats: combineStats(items),
        date: 'Disconnected',
        suggestions: [],
        countries: [],
        alsoNamed: [],
        disconnected: true,
      });
    }
    return found;
  });

  /**
   * Towns asked about since the page opened, by point to two decimal places, which is about a
   * kilometre, and by reach to the kilometre
   */
  const placeTowns: Record<string, Town[]> = {};
  const placeKey = ({ at: [lat, lng], reach }: PlaceQuery) =>
    `${lat.toFixed(2)},${lng.toFixed(2)},${reach.toFixed(0)}`;

  /** Each cluster's centre and reach as last found, by profile and cluster, with its size then */
  const places = new Map<string, { size: number; places: ClusterPlace[] }>();

  /** Each cluster's countries as last found, by profile and cluster, with its size then */
  const foundCountries = new Map<string, { size: number; countries: string[] }>();

  /** Asks the server for the towns near places not asked about before, in as many requests as it takes. */
  async function askPlaceTowns(queries: readonly PlaceQuery[]) {
    const unknown = new Map<string, PlaceQuery>();
    for (const point of queries) {
      const key = placeKey(point);
      if (!(key in placeTowns)) unknown.set(key, point);
    }
    const keys = [...unknown.keys()];
    for (let start = 0; start < keys.length; start += MAX_PLACES_PER_REQUEST) {
      const batch = keys.slice(start, start + MAX_PLACES_PER_REQUEST);
      const response = await fetch('/api/network/places', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ places: batch.map((key) => unknown.get(key)) }),
      });
      if (!response.ok) {
        if (response.status !== 401) {
          console.error('Could not suggest names', response.status, await response.text());
        }
        return;
      }
      const { towns } = (await response.json()) as { towns: Town[][] };
      batch.forEach((key, i) => (placeTowns[key] = towns[i] ?? []));
    }
  }

  const townKey = ({ name, at }: Town) => `${name}@${at.join(',')}`;

  /** How near a cluster's lines must pass a town's point, in metres, for it to cover the town */
  const COVERED_TOWN = 500;

  /** A town's owner: the cluster whose lines pass nearest it, and how near, in metres */
  interface Owner {
    id: string;
    distance: number;
  }

  /** For each town looked at with the current clusters, the one passing nearest it */
  let owners = { of: undefined as ClusterResult | undefined, by: new Map<string, Owner>() };

  /** The clusters that pass nearest the towns, as far as any pass near enough. */
  async function townOwners(towns: readonly Town[]): Promise<ReadonlyMap<string, Owner>> {
    const current = result.value;
    if (owners.of !== current) owners = { of: current, by: new Map() };
    const known = owners.by;
    const unknown = [...new Map(towns.map((town) => [townKey(town), town])).values()].filter(
      (town) => !known.has(townKey(town)),
    );
    if (!unknown.length) return known;
    const all = clusters.value.filter(({ id }) => id);
    const nearest = await nearestInWorker(
      all.map(({ items }) => items),
      unknown.map(({ at }) => at),
    );
    unknown.forEach((town, i) => {
      const found = nearest[i];
      const id = found && all[found.cluster].id;
      if (found && id) known.set(townKey(town), { id, distance: found.distance });
    });
    return known;
  }

  /**
   * Suggests towns as names for each cluster: the one it is centred on, or failing that one of its
   * secondary centres, then the rest, for naming it otherwise.
   */
  async function suggest() {
    const { profile } = result.value;
    const all = clusters.value.flatMap((cluster) =>
      cluster.id ? [{ cluster, id: cluster.id, key: suggestionKey(profile, cluster.id) }] : [],
    );
    const stale = all.filter(({ cluster, key }) => places.get(key)?.size !== cluster.items.length);
    if (stale.length) {
      const found = await placesInWorker(
        stale.map(({ cluster }) => cluster.items),
        true,
      );
      stale.forEach(({ cluster, key }, i) =>
        places.set(key, { size: cluster.items.length, places: found[i] }),
      );
    }
    const placesOf = (key: string) => places.get(key)?.places ?? [];
    await askPlaceTowns(all.flatMap(({ key }) => placesOf(key)));

    // A town goes to the cluster, named or not, whose lines pass nearest it
    const owners = await townOwners(
      all.flatMap(({ key }) => placesOf(key).flatMap((place) => placeTowns[placeKey(place)] ?? [])),
    );

    /** The town a cluster takes from around one of its places, if it owns any there */
    const townAt = (place: PlaceQuery, id: string) => {
      const owned = (placeTowns[placeKey(place)] ?? []).flatMap((town) => {
        const owner = owners.get(townKey(town));
        return owner?.id === id ? [{ name: town.name, distance: owner.distance }] : [];
      });
      // One its lines pass through comes first, as a town it only lies near is less its own
      return (owned.find(({ distance }) => distance <= COVERED_TOWN) ?? owned[0])?.name;
    };

    const next = { ...suggestions.value };
    let changed = false;
    for (const { id, key } of all) {
      // Its own place first, then its secondary centres, each town once
      const found: Suggestion[] = [];
      for (const place of placesOf(key)) {
        const name = townAt(place, id);
        if (name && !found.some((suggestion) => suggestion.name === name)) {
          found.push({ name, at: place.at, activities: place.activities });
        }
      }
      if (JSON.stringify(found) === JSON.stringify(next[key] ?? [])) continue;
      if (found.length) next[key] = found;
      else delete next[key];
      changed = true;
    }
    if (changed) suggestions.value = next;

    // The countries of those left with no name to show
    const unnamed = all.filter(({ cluster, key }) => !cluster.name && !next[key]?.length);
    const unknown = unnamed.filter(
      ({ cluster, key }) => foundCountries.get(key)?.size !== cluster.items.length,
    );
    if (unknown.length) {
      const found = await countriesInWorker(unknown.map(({ cluster }) => cluster.items));
      unknown.forEach(({ cluster, key }, i) =>
        foundCountries.set(key, { size: cluster.items.length, countries: found[i] }),
      );
    }
    const nextCountries = Object.fromEntries(
      unnamed.flatMap(({ key }) => {
        const codes = foundCountries.get(key)?.countries;
        return codes?.length ? [[key, codes]] : [];
      }),
    );
    if (JSON.stringify(nextCountries) !== JSON.stringify(countries.value)) {
      countries.value = nextCountries;
    }
  }

  let suggesting = false;
  let suggestAgain = false;
  async function suggestInTurn() {
    if (suggesting) {
      suggestAgain = true;
      return;
    }
    suggesting = true;
    try {
      do {
        suggestAgain = false;
        await suggest();
      } while (suggestAgain);
    } catch (cause) {
      console.error('Could not suggest names', cause);
    } finally {
      suggesting = false;
    }
  }

  // Once the activities have loaded, so that half-loaded clusters are not looked up
  watch([active, () => activityStore.loading, clusters], ([isActive, loading]) => {
    if (isActive && !loading) void suggestInTurn();
  });

  /** The activities of each activity's cluster, which is itself alone where it connects to none */
  const clusterIds = computed(() => {
    const byActivity = new Map<string, string[]>();
    for (const { items, disconnected } of clusters.value) {
      if (disconnected) continue;
      const ids = items.map((item) => item.id);
      for (const id of ids) byActivity.set(id, ids);
    }
    return byActivity;
  });

  function clusterOf(id: string): string[] {
    return clusterIds.value.get(id) ?? [id];
  }

  function setName(profile: string, key: string, name: ClusterName | null) {
    change({ type: 'name', profile, key, name });
  }

  const canAddProfile = computed(() => profiles.value.length < MAX_PROFILES);

  /** Whether the active profile has room for another named cluster */
  const canName = computed(
    () => Object.keys(names.value[result.value.profile] ?? {}).length < MAX_NAMES_PER_PROFILE,
  );

  /**
   * Name a cluster, or take its name away with a blank one. A name is kept at `centre`, a point on
   * the cluster's lines such as the centre a suggested town is at, or else at the cluster's own
   * centre, and goes to whichever cluster passes near there.
   */
  async function rename(cluster: NetworkCluster, name: string, centre?: LatLng) {
    const { profile } = result.value;
    const trimmed = name.trim();
    if (cluster.name) {
      const current = names.value[profile]?.[cluster.name.key];
      if (current) {
        setName(
          profile,
          cluster.name.key,
          trimmed ? { ...current, name: trimmed, at: centre ?? current.at } : null,
        );
      }
      return;
    }
    if (!trimmed || cluster.group === undefined) return;
    const before = result.value;
    const at = centre ?? (await placesInWorker([cluster.items]))[0]?.[0]?.at;
    if (!at || result.value.profile !== profile) return;
    const key = at.join(',');
    setName(profile, key, { name: trimmed, created: Date.now(), at });
    // Clustered again meanwhile, it is looked for again
    if (result.value !== before || !names.value[profile]?.[key]) return;
    result.value = {
      ...before,
      placed: { ...before.placed, [key]: cluster.group },
      looked: new Set([...before.looked, key]),
    };
  }

  /** Give a cluster the name suggested for it. */
  function acceptSuggestion(cluster: NetworkCluster) {
    if (cluster.suggestion) void rename(cluster, cluster.suggestion.name, cluster.suggestion.at);
  }

  /** Show one of the names a cluster is also known by in place of its own. */
  function preferAlias(cluster: NetworkCluster, alias: ClusterAlias) {
    const { profile } = result.value;
    const current = cluster.name && names.value[profile]?.[cluster.name.key];
    const other = names.value[profile]?.[alias.key];
    if (!cluster.name || !current || !other) return;
    setName(profile, cluster.name.key, { ...current, name: other.name });
    setName(profile, alias.key, { ...other, name: current.name });
  }

  /** Forget a name a cluster is also known by. */
  function forgetAlias(alias: ClusterAlias) {
    setName(result.value.profile, alias.key, null);
  }

  /** A profile not yet saved, starting from the filter on the activities page */
  function draftProfile(): NetworkProfile {
    return makeProfile('', { ...activityStore.liveFilterModel });
  }

  function saveProfile(profile: NetworkProfile) {
    change({ type: 'profile', profile });
    activeProfileId.value = profile.id;
  }

  function deleteProfile(id: string) {
    if (profiles.value.length < 2) return;
    change({ type: 'deleteProfile', id });
  }

  /** Takes the names away from every cluster in a profile. */
  function clearNames(profile: string) {
    if (names.value[profile]) change({ type: 'clearNames', profile });
  }

  return {
    active,
    profiles,
    activeProfileId,
    activeProfile,
    activities,
    clustering,
    error,
    clusters,
    names,
    pending,
    saved,
    canAddProfile,
    canName,

    clusterOf,
    rename,
    acceptSuggestion,
    preferAlias,
    forgetAlias,
    draftProfile,
    saveProfile,
    deleteProfile,
    clearNames,
  };
});
