import {
  type Activity,
  applyNetworkChange,
  type ClusterName,
  type ClusterNames,
  MAX_NAMES_PER_PROFILE,
  MAX_PROFILES,
  type NetworkData,
  withinNetworkLimits,
} from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { allFilterFields, type FilterModel, makeMapItemFilter } from '@/types/FilterModel';
import { clusterInWorker, SupersededError } from '@/utils/network/clusterInWorker';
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
  /** The activity the name is kept against */
  anchor: string;
  name: string;
}

export interface NetworkCluster extends MapItemGroup {
  /** The oldest activity, which a new name is kept against; none for the disconnected */
  anchor?: string;
  /** The name shown, and the activity it is kept against */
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
  watch(
    [profiles, activeProfile],
    () => saveNetworkProfiles({ profiles: profiles.value, active: activeProfile.value.id }),
    // At once, so that the profile made on a first visit keeps its id, and its names with it
    { deep: true, immediate: true },
  );

  const names = ref<ClusterNames>(loadClusterNames() ?? {});
  watch(names, () => saveClusterNames(names.value), { deep: true });

  const data = (): NetworkData<FilterModel> => ({ profiles: profiles.value, names: names.value });

  /** All of this browser's profiles and names, as changes that would make them */
  function everything(): StoredNetworkChange[] {
    return [
      ...profiles.value.map((profile): StoredNetworkChange => ({ type: 'profile', profile })),
      ...Object.entries(names.value).flatMap(([profile, byAnchor]) =>
        Object.entries(byAnchor).map(
          ([anchor, name]): StoredNetworkChange => ({ type: 'name', profile, anchor, name }),
        ),
      ),
    ];
  }

  /**
   * The changes not yet on the server. A browser that kept profiles before the server did sends
   * them all.
   */
  const pending = ref<StoredNetworkChange[]>(loadNetworkChanges() ?? (stored ? everything() : []));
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
        if (!server.profiles.length) {
          // Nothing kept there yet: this browser's profiles and names are the first
          if (!pending.value.length) pending.value.push(...everything());
          syncAgain = true;
          continue;
        }
        profiles.value = server.profiles;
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

  /** Makes a change here, and sends it to the server shortly, unless it goes past a limit. */
  function change(made: StoredNetworkChange) {
    if (!withinNetworkLimits(data(), made)) return;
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

  const result = shallowRef<ClusterResult>({ profile: '', activities: [], groups: [] });
  const clustering = ref(false);
  const error = ref<string>();

  async function cluster(profile: string, list: readonly Activity[]) {
    try {
      result.value = { profile, activities: list, groups: await clusterInWorker(list) };
      error.value = undefined;
    } catch (cause) {
      if (cause instanceof SupersededError) return;
      console.error('Clustering failed', cause);
      error.value = 'The activities could not be grouped';
    }
    clustering.value = false;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    [active, activities],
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
    const { profile, activities: list, groups } = result.value;
    const byId = new Map(list.map((activity) => [activity.id, activity]));
    const profileNames = names.value[profile] ?? {};

    const newestFirst = (ids: readonly string[]) =>
      ids
        .map((id) => byId.get(id))
        .filter((activity) => !!activity)
        .sort((a, b) => b.date - a.date);

    const found: NetworkCluster[] = [];
    const alone: string[] = [];
    for (const group of groups) {
      if (group.length === 1) {
        alone.push(group[0]);
        continue;
      }
      const items = newestFirst(group);
      const oldest = items[items.length - 1];
      const [name, ...alsoNamed] = items
        .flatMap((item) => {
          const entry = profileNames[item.id];
          return entry ? [{ anchor: item.id, name: entry.name, created: entry.created }] : [];
        })
        .sort((a, b) => a.created - b.created || a.anchor.localeCompare(b.anchor))
        .map(({ anchor, name }) => ({ anchor, name }));
      found.push({
        items,
        stats: combineStats(items),
        date: name?.name ?? 'Unnamed',
        anchor: oldest.id,
        name,
        alsoNamed,
        disconnected: false,
      });
    }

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

  function setName(profile: string, anchor: string, name: ClusterName | null) {
    change({ type: 'name', profile, anchor, name });
  }

  const canAddProfile = computed(() => profiles.value.length < MAX_PROFILES);

  /** Whether the active profile has room for another named cluster */
  const canName = computed(
    () => Object.keys(names.value[result.value.profile] ?? {}).length < MAX_NAMES_PER_PROFILE,
  );

  /** Name a cluster, or take its name away with a blank one. */
  function rename(cluster: NetworkCluster, name: string) {
    const { profile } = result.value;
    const anchor = cluster.name?.anchor ?? cluster.anchor;
    if (!anchor) return;
    const trimmed = name.trim();
    const created = names.value[profile]?.[anchor]?.created ?? Date.now();
    setName(profile, anchor, trimmed ? { name: trimmed, created } : null);
  }

  /** Show one of the names a cluster is also known by in place of its own. */
  function preferAlias(cluster: NetworkCluster, alias: ClusterAlias) {
    const { profile } = result.value;
    const current = cluster.name && names.value[profile]?.[cluster.name.anchor];
    const other = names.value[profile]?.[alias.anchor];
    if (!cluster.name || !current || !other) return;
    setName(profile, cluster.name.anchor, { ...current, name: other.name });
    setName(profile, alias.anchor, { ...other, name: current.name });
  }

  /** Forget a name a cluster is also known by. */
  function forgetAlias(alias: ClusterAlias) {
    setName(result.value.profile, alias.anchor, null);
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
