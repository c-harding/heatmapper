<script setup lang="ts">
import { computed } from 'vue';

import { GroupLevel, useActivityStore } from '@/stores/ActivityStore';

import UISummarySection from '../ui/summary/UISummarySection.vue';
import UIDropdown from '../ui/UIDropdown.vue';
import controlsStyle from './controls.module.scss';

const activityStore = useActivityStore();

const groupLevels = [
  { value: GroupLevel.OFF, label: 'None', summary: 'disabled' },
  { value: GroupLevel.WEEKLY_MO, label: 'Week (Mon–Sun)', summary: 'by week (Mon–Sun)' },
  { value: GroupLevel.WEEKLY_SA, label: 'Week (Sat–Fri)', summary: 'by week (Sat–Fri)' },
  { value: GroupLevel.WEEKLY_SU, label: 'Week (Sun–Sat)', summary: 'by week (Sun–Sat)' },
  { value: GroupLevel.MONTHLY, label: 'Month', summary: 'by month' },
  { value: GroupLevel.YEARLY, label: 'Year', summary: 'by year' },
];

const summary = computed(
  () =>
    (groupLevels.find((level) => level.value === activityStore.groupLevel) ?? groupLevels[0])
      .summary,
);
</script>

<template>
  <UISummarySection
    section="group"
    icon="segment"
    :summary="summary"
    heading="Grouping"
    :isActive="activityStore.groupLevel !== GroupLevel.OFF"
  >
    <template #default>
      <div :class="controlsStyle.grid">
        <label>
          <span>Group by</span>
          <UIDropdown v-model="activityStore.groupLevel" :options="groupLevels" />
        </label>
      </div>
    </template>
  </UISummarySection>
</template>
