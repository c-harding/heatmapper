<script setup lang="ts">
import { computed } from 'vue';

import { useActivityStore } from '@/stores/ActivityStore';

import UISummarySection from '../ui/summary/UISummarySection.vue';
import UICheckbox from '../ui/UICheckbox.vue';

const activityStore = useActivityStore();

const summary = computed(() =>
  [
    activityStore.useRoutes &&
      activityStore.displayOptions.showActivities &&
      'showing past activities',
  ].filter((string): string is string => !!string),
);

const isActive = computed(() => activityStore.displayOptions.showActivities);
</script>

<template>
  <UISummarySection
    v-if="activityStore.useRoutes"
    section="display"
    icon="visibility"
    heading="Display"
    :summary
    :isActive
  >
    <template #default>
      <UICheckbox
        v-model="activityStore.displayOptions.showActivities"
        title="Show past activities as a background layer"
        :iconScale="0.8"
      >
        Show past activities
      </UICheckbox>
    </template>
  </UISummarySection>
</template>
