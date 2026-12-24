<script setup lang="ts">
import { MAX_NAME_LENGTH } from '@strava-heatmapper/shared/interfaces';
import { computed, reactive, ref, watch } from 'vue';

import { provideFilterTarget } from '@/services/useFilterTarget';
import { type NetworkProfile, useNetworkStore } from '@/stores/NetworkStore';
import { liveRange } from '@/types/FilterModel';

import SidebarFilter from '../sidebar/SidebarFilter.vue';
import ErrorTooltip from '../tooltip/ErrorTooltip.vue';
import { useErrorTooltip } from '../tooltip/useErrorTooltip';
import UIVerticalTabContainer from '../ui/tabs/UIVerticalTabContainer.vue';
import UIButton from '../ui/UIButton.vue';
import UIModal from '../ui/UIModal.vue';
import UITextField from '../ui/UITextField.vue';

const { profile, isNew } = defineProps<{
  /** The profile to edit, which is copied, and only changed on Save */
  profile: NetworkProfile;
  isNew: boolean;
}>();

const open = defineModel<boolean>({ required: true });

const networkStore = useNetworkStore();

const name = ref(profile.name);
const filter = reactive({ ...profile.filter });

const { targetRef: nameLabel, errorMessage: warning, dismissLast, showError } = useErrorTooltip();
watch(name, (value) => {
  if (value.length >= MAX_NAME_LENGTH) {
    showError(`Names can be up to ${MAX_NAME_LENGTH} characters`);
  }
});
// Not left behind on the page once the dialog has gone
watch(open, (isOpen) => {
  if (!isOpen) dismissLast();
});

provideFilterTarget({
  model: filter,
  get liveModel() {
    return {
      ...filter,
      distance: liveRange(filter.distance),
      elevation: liveRange(filter.elevation),
    };
  },
  saveable: false,
});

const canDelete = computed(() => !isNew && networkStore.profiles.length > 1);

function save() {
  if (!name.value.trim()) return;
  networkStore.saveProfile({ id: profile.id, name: name.value.trim(), filter: { ...filter } });
  open.value = false;
}

function close() {
  open.value = false;
}

const confirmingDelete = ref(false);

const nameCount = computed(() => Object.keys(networkStore.names[profile.id] ?? {}).length);
const namedClusters = computed(
  () =>
    `${nameCount.value.toLocaleString('en-GB')} ${nameCount.value === 1 ? 'named cluster' : 'named clusters'}`,
);

/** How many named clusters go with the profile, as the confirmation tells */
const namesLost = computed(() =>
  nameCount.value
    ? `Its ${namedClusters.value} will be deleted with it, in every browser.`
    : 'It has no named clusters.',
);

function confirmDelete(isOpen: boolean) {
  confirmingDelete.value = isOpen;
}

function remove() {
  networkStore.deleteProfile(profile.id);
  confirmingDelete.value = false;
  open.value = false;
}

/** How many clusters the profile makes, and how many of them are named, once it is clustered */
const groupCounts = computed(() => {
  if (networkStore.clustering || networkStore.activeProfile.id !== profile.id) return undefined;
  const groups = networkStore.clusters.filter(({ id }) => id);
  if (!groups.length) return undefined;
  const named = groups.filter(({ name }) => name).length;
  const total = `${groups.length.toLocaleString('en-GB')} ${groups.length === 1 ? 'cluster' : 'clusters'}`;
  return `${total}, ${named.toLocaleString('en-GB')} with ${named === 1 ? 'a name' : 'names'}`;
});

const confirmingReset = ref(false);

function confirmReset(isOpen: boolean) {
  confirmingReset.value = isOpen;
}

function resetNames() {
  networkStore.clearNames(profile.id);
  confirmingReset.value = false;
}
</script>

<template>
  <UIModal v-model="open" :class="$style.dialog" :heading="isNew ? 'New profile' : 'Edit profile'">
    <form :class="$style.form" @submit.prevent="save">
      <label ref="nameLabel" :class="$style.name">
        <span>Name</span>
        <UITextField
          v-model="name"
          placeholder="Running and walking"
          :maxlength="MAX_NAME_LENGTH"
        />
      </label>

      <UIVerticalTabContainer v-slot="{ makeTab }" bare>
        <SidebarFilter :tab="makeTab('filter')" />
      </UIVerticalTabContainer>

      <ErrorTooltip :errorMessage="warning" @dismiss="dismissLast" />

      <div v-if="!isNew && (groupCounts || nameCount)" :class="$style.names">
        <span v-if="groupCounts" :class="$style.counts">{{ groupCounts }}</span>
        <span :class="$style.gap" />
        <UIButton
          v-if="nameCount"
          type="button"
          icon="settings_backup_restore"
          @click="confirmReset(true)"
        >
          Reset names
        </UIButton>
      </div>

      <div :class="$style.buttons">
        <UIButton v-if="canDelete" type="button" danger icon="delete" @click="confirmDelete(true)">
          Delete
        </UIButton>
        <span :class="$style.gap" />
        <UIButton type="button" @click="close"> Cancel </UIButton>
        <UIButton type="submit" :disabled="!name.trim()"> Save </UIButton>
      </div>
    </form>
  </UIModal>
  <UIModal v-model="confirmingDelete" :heading="`Delete “${profile.name}”?`">
    <p>{{ namesLost }}</p>
    <div :class="$style.confirmButtons">
      <UIButton @click="confirmDelete(false)">Cancel</UIButton>
      <UIButton danger @click="remove">Delete profile</UIButton>
    </div>
  </UIModal>
  <UIModal v-model="confirmingReset" :heading="`Reset names in “${profile.name}”?`">
    <p>
      Its {{ namedClusters }} will lose {{ nameCount === 1 ? 'its name' : 'their names' }}, in every
      browser.
    </p>
    <div :class="$style.confirmButtons">
      <UIButton @click="confirmReset(false)">Cancel</UIButton>
      <UIButton danger @click="resetNames">Reset names</UIButton>
    </div>
  </UIModal>
</template>

<style module lang="scss">
.dialog {
  width: 25em;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 1em;
}

.name {
  display: flex;
  flex-direction: column;

  // Closer to its label than its margin would put it, as the filter's fields are
  > :last-child {
    margin-block-start: 0.25rem;
  }

  > span {
    padding-inline: 0.5rem;
    font-size: 0.75em;
    font-weight: 600;
    color: var(--color-mid);
  }
}

.names {
  display: flex;
  align-items: center;
  gap: 0.5em;
}

.counts {
  padding-inline-start: 0.5rem;
  font-size: 0.9em;
  color: var(--color-mid);
}

.buttons {
  display: flex;
  align-items: center;
  gap: 0.5em;
}

.gap {
  flex: 1;
}

.confirmButtons {
  display: flex;
  justify-content: flex-end;
  margin-inline-end: -0.5rem;
}
</style>
