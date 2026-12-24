<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { useActivityStore } from '@/stores/ActivityStore';
import { useContinueLoginStore } from '@/stores/ContinueLoginStore';
import { useUserStore } from '@/stores/UserStore';
import { combineCallbacks } from '@/utils/functions';
import { useResettingRef } from '@/utils/resetting-ref';

import { TooltipError } from '../tooltip/TooltipError';
import UIButton from '../ui/UIButton.vue';
import UIButtonGroup from '../ui/UIButtonGroup.vue';
import UILabelledIcon from '../ui/UILabelledIcon.vue';
import UIModal from '../ui/UIModal.vue';
import UIMultiText from '../ui/UIMultiText.vue';
import controlsStyle from './controls.module.scss';
import LoadingStatus from './LoadingStatus.vue';
import SettingsContainer from './SettingsContainer.vue';
import UserLogin from './UserLogin.vue';

/** The range to load, which is everything when neither end is set */
const { start, end } = defineProps<{ start?: Date; end?: Date }>();

defineSlots<{
  /** Controls placed in the grid above the buttons */
  default?: () => unknown;
}>();

const activityStore = useActivityStore();

const userStore = useUserStore();
const continueLoginStore = useContinueLoginStore();

const continueLogin = computed(() =>
  combineCallbacks([userStore.continueLogin, activityStore.continueLogin]),
);

const settingsOpen = ref(false);

function onLogout(): void {
  document.cookie = `token=;expires=${new Date(0).toUTCString()}`;
  activityStore.discardCache(true, true);
  settingsOpen.value = false;
}

async function settingsButton() {
  try {
    await userStore.getUser();
    settingsOpen.value = true;
  } catch (cause) {
    throw new TooltipError('Cannot load user options', { timeout: 0, cause });
  }
}

const loading = defineModel<boolean>('loading', { default: false });

const unchangedSinceLoad = useResettingRef(false, 60 * 60 * 1000);

async function loadButton() {
  loading.value = true;

  /** Keep existing data unless the form is unchanged since the last click */
  const partialLoad = !unchangedSinceLoad.value;

  try {
    await activityStore.load(partialLoad, start, end);
  } catch (cause) {
    const message = `An error occurred when fetching the ${activityStore.useRoutes ? 'routes' : 'activities'}`;
    console.error(message, cause);
    throw new TooltipError(message, { timeout: 0, cause });
  } finally {
    loading.value = false;
  }
  unchangedSinceLoad.value = true;
}

function cancelButton() {
  activityStore.cancelLoading();
  unchangedSinceLoad.value = false;
}

function clearButton() {
  activityStore.discardCache(
    { activities: !activityStore.useRoutes, routes: activityStore.useRoutes },
    true,
  );
  unchangedSinceLoad.value = false;
}

watch([() => start, () => end, () => activityStore.useRoutes], () => {
  unchangedSinceLoad.value = false;
});
</script>

<template>
  <div :class="[controlsStyle.grid, controlsStyle.center]">
    <slot />
    <div :class="controlsStyle.buttons">
      <UIButtonGroup>
        <UIButton @click="loadButton">
          <UIMultiText
            :texts="{ load: 'Load', reload: 'Reload' }"
            :selected="unchangedSinceLoad ? 'reload' : 'load'"
          />
        </UIButton>
        <UIButton @click="loading ? cancelButton() : clearButton()">
          <UIMultiText :selected="loading ? 'cancel' : 'discard'">
            <template #cancel> Cancel </template>
            <template #discard>
              <UILabelledIcon icon="delete"> Clear </UILabelledIcon>
            </template>
          </UIMultiText>
        </UIButton>
      </UIButtonGroup>
      <UIButton icon="settings" @click="settingsButton"> Settings </UIButton>
    </div>
  </div>
  <UserLogin
    v-if="continueLogin"
    :reconnect="continueLoginStore.reconnecting"
    @login="continueLogin($event)"
  />
  <LoadingStatus v-else :useRoutes="activityStore.useRoutes" :error="activityStore.error" />

  <UIModal v-if="userStore.user" v-model="settingsOpen" :class="$style.modal" heading="Settings">
    <SettingsContainer :user="userStore.user" @logout="onLogout" />
  </UIModal>
</template>

<style module lang="scss">
.modal {
  width: 30em;
}
</style>
