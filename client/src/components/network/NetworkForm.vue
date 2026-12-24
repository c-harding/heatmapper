<script setup lang="ts">
import { MAX_PROFILES } from '@strava-heatmapper/shared/interfaces';
import { computed, ref } from 'vue';

import { type NetworkProfile, useNetworkStore } from '@/stores/NetworkStore';

import LoadControls from '../sidebar/LoadControls.vue';
import ErrorTooltip from '../tooltip/ErrorTooltip.vue';
import { useErrorTooltip } from '../tooltip/useErrorTooltip';
import UIButton from '../ui/UIButton.vue';
import UIDropdown from '../ui/UIDropdown.vue';
import UIIcon from '../ui/UIIcon.vue';
import ProfileDialog from './ProfileDialog.vue';

const networkStore = useNetworkStore();

/** The dropdown's value that starts a new profile rather than choosing one */
const NEW_PROFILE = '\0new';

const profileOptions = computed(() => [
  networkStore.profiles.map(({ id, name }) => ({ value: id, label: name })),
  [{ value: NEW_PROFILE, label: 'New profile…' }],
]);

const editing = ref<{ profile: NetworkProfile; isNew: boolean }>();
const dialogOpen = computed({
  get: () => !!editing.value,
  set: (open) => {
    if (!open) editing.value = undefined;
  },
});

/** Changed to redraw the dropdown, which would otherwise go on showing "New profile…" */
const dropdownKey = ref(0);

const {
  targetRef: profileLabel,
  errorMessage: warning,
  dismissLast,
  showError,
} = useErrorTooltip();

const chosenProfile = computed({
  get: () => networkStore.activeProfile.id,
  set: (id: string | undefined) => {
    if (id === NEW_PROFILE) {
      if (networkStore.canAddProfile) {
        editing.value = { profile: networkStore.draftProfile(), isNew: true };
      } else {
        showError(`Up to ${MAX_PROFILES} profiles can be kept: delete one to make another`);
      }
      dropdownKey.value += 1;
    } else if (id) {
      networkStore.activeProfileId = id;
    }
  },
});

function editProfile() {
  editing.value = { profile: networkStore.activeProfile, isNew: false };
}
</script>

<template>
  <aside :class="$style.networkForm">
    <div :class="$style.header">
      <RouterLink to="/" :class="$style.back" aria-label="Back to activities">
        <UIIcon icon="arrow_back" />
      </RouterLink>
      <h1 :class="$style.title">Network</h1>
    </div>

    <LoadControls />

    <div :class="$style.profile">
      <label ref="profileLabel" :class="$style.profileLabel">
        <span>Profile</span>
        <UIDropdown :key="dropdownKey" v-model="chosenProfile" :options="profileOptions" />
      </label>
      <UIButton icon="edit" aria-label="Edit profile" @click="editProfile" />
    </div>

    <p v-if="networkStore.error" :class="$style.status">{{ networkStore.error }}</p>
    <p v-else-if="networkStore.clustering" :class="$style.status">Finding networks…</p>

    <ErrorTooltip :errorMessage="warning" @dismiss="dismissLast" />

    <ProfileDialog
      v-if="editing"
      :key="editing.profile.id"
      v-model="dialogOpen"
      :profile="editing.profile"
      :isNew="editing.isNew"
    />
  </aside>
</template>

<style module lang="scss">
.networkForm {
  --form-inline-padding: 1rem;

  padding-inline: var(--form-inline-padding);
  display: flex;
  flex-direction: column;
  gap: 0.5em;
}

.header {
  display: flex;
  align-items: center;
  gap: 0.25em;
  margin-inline-start: -0.5em;
}

.back {
  display: grid;
  place-items: center;
  min-width: max(2em, var(--tap-min));
  min-height: max(2em, var(--tap-min));
  border-radius: var(--control-border-radius);
  color: inherit;

  &[href] {
    color: inherit;
  }

  &:hover {
    background: var(--background-strong);
  }
}

.title {
  margin: 0;
  font-size: 1.25em;
}

.profile {
  display: flex;
  align-items: flex-end;
  gap: 0.5em;
}

.profileLabel {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;

  > span {
    font-size: 0.75em;
    font-weight: 600;
    color: var(--color-mid);
    padding-inline: 0.5rem;
  }
}

.status {
  margin: 0;
  font-size: 0.875em;
  color: var(--color-mid);
  text-align: center;
}
</style>
