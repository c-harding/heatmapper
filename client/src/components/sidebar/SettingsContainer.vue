<script lang="ts" setup>
import { type UserInfo } from '@strava-heatmapper/shared/interfaces';

import CalendarSettings from './CalendarSettings.vue';
import UserSettings from './UserSettings.vue';

const { user } = defineProps<{
  user: UserInfo;
}>();

const emit = defineEmits<{
  logout: [];
}>();
</script>
<template>
  <section :class="$style.section">
    <UserSettings :user="user" @logout="emit('logout')" />
  </section>
  <section :class="$style.section">
    <CalendarSettings :user="user" />
  </section>
</template>

<style module lang="scss">
// Set apart as the tabs are from their panels
.section + .section {
  margin-block-start: 1rem;
  border-block-start: 1px solid var(--color-weak);
}
</style>
