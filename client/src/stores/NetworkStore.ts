import { type Activity } from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';

import { allFilterFields, makeMapItemFilter } from '@/types/FilterModel';
import { clusterInWorker, SupersededError } from '@/utils/network/clusterInWorker';
import { combineStats } from '@/utils/stats';
import {
  loadClusterNames,
  loadNetworkProfiles,
  saveClusterNames,
  saveNetworkProfiles,
  type StoredClusterNames,
  type StoredNetworkProfile,
} from '@/utils/storage';

import { type MapItemGroup, useActivityStore } from './ActivityStore';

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

const makeProfile = (name: string, filter: NetworkProfile['filter'] = {}): NetworkProfile => ({
  id: crypto.randomUUID(),
  name,
  filter,
});

export const useNetworkStore = defineStore('network', () => {
  const activityStore = useActivityStore();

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

  const names = ref<StoredClusterNames>(loadClusterNames() ?? {});
  watch(names, () => saveClusterNames(names.value), { deep: true });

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
          return entry ? [{ anchor: item.id, name: entry.name, size: entry.size }] : [];
        })
        .sort((a, b) => b.size - a.size)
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

  // A name alone in its cluster takes on the cluster's size, so that it wins over a smaller
  // cluster's name once the two join
  watch(clusters, (list) => {
    const profileNames = names.value[result.value.profile];
    if (!profileNames) return;
    for (const { name, alsoNamed, items } of list) {
      const stored = name && !alsoNamed.length && profileNames[name.anchor];
      if (stored && stored.size !== items.length) stored.size = items.length;
    }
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

  function namesOf(profile: string) {
    return (names.value[profile] ??= {});
  }

  /** Name a cluster, or take its name away with a blank one. */
  function rename(cluster: NetworkCluster, name: string) {
    const profileNames = namesOf(result.value.profile);
    const anchor = cluster.name?.anchor ?? cluster.anchor;
    if (!anchor) return;
    const trimmed = name.trim();
    if (trimmed) {
      profileNames[anchor] = {
        name: trimmed,
        size: Math.max(profileNames[anchor]?.size ?? 0, cluster.items.length),
      };
    } else {
      delete profileNames[anchor];
    }
  }

  /** Show one of the names a cluster is also known by in place of its own. */
  function preferAlias(cluster: NetworkCluster, alias: ClusterAlias) {
    const profileNames = namesOf(result.value.profile);
    const current = cluster.name && profileNames[cluster.name.anchor];
    const other = profileNames[alias.anchor];
    if (!current || !other) return;
    [current.name, other.name] = [other.name, current.name];
  }

  /** Forget a name a cluster is also known by. */
  function forgetAlias(alias: ClusterAlias) {
    delete namesOf(result.value.profile)[alias.anchor];
  }

  /** A profile not yet saved, starting from the filter on the activities page */
  function draftProfile(): NetworkProfile {
    return makeProfile('', { ...activityStore.liveFilterModel });
  }

  function saveProfile(profile: NetworkProfile) {
    const index = profiles.value.findIndex(({ id }) => id === profile.id);
    if (index === -1) profiles.value.push(profile);
    else profiles.value[index] = profile;
    activeProfileId.value = profile.id;
  }

  function deleteProfile(id: string) {
    if (profiles.value.length < 2) return;
    profiles.value = profiles.value.filter((profile) => profile.id !== id);
    delete names.value[id];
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

    clusterOf,
    rename,
    preferAlias,
    forgetAlias,
    draftProfile,
    saveProfile,
    deleteProfile,
  };
});
