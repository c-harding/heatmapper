import {
  type Activity,
  applyNetworkChange,
  type ClusterName,
  type ClusterNames,
  type LatLng,
  MAX_NAMES_PER_PROFILE,
  MAX_PROFILES,
  type NetworkData,
  withinNetworkLimits,
} from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { allFilterFields, type FilterModel, makeMapItemFilter } from '@/types/FilterModel';
import { centreInWorker, clusterInWorker, SupersededError } from '@/utils/network/clusterInWorker';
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
  /** Names of clusters that have since joined this one */
  alsoNamed: ClusterAlias[];
  /** Whether this gathers the activities that connect to nothing */
  disconnected: boolean;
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
    if (made.type === 'deleteProfile' && unsaved(made.id)) {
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
        alsoNamed: [],
        disconnected: true,
      });
    }
    return found;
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
   * Name a cluster, or take its name away with a blank one. A new name is kept at the cluster's
   * centre, and goes to whichever cluster passes near there.
   */
  async function rename(cluster: NetworkCluster, name: string) {
    const { profile } = result.value;
    const trimmed = name.trim();
    if (cluster.name) {
      const current = names.value[profile]?.[cluster.name.key];
      if (current)
        setName(profile, cluster.name.key, trimmed ? { ...current, name: trimmed } : null);
      return;
    }
    if (!trimmed || cluster.group === undefined) return;
    const before = result.value;
    const at = await centreInWorker(cluster.items);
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
    preferAlias,
    forgetAlias,
    draftProfile,
    saveProfile,
    deleteProfile,
  };
});
