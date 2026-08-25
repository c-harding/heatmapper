<script setup lang="ts">
import { computed } from 'vue';

import { formatDate, formatDateRange } from '@/utils/numberFormat';
import { useUndoable } from '@/utils/useUndoable';

import UISummarySection from '../ui/summary/UISummarySection.vue';
import UIButton from '../ui/UIButton.vue';
import UIDateInput from '../ui/UIDateInput.vue';
import UIMultiText from '../ui/UIMultiText.vue';
import controlsStyle from './controls.module.scss';

const start = defineModel<Date>('start');
const end = defineModel<Date>('end');

const isActive = computed(() => !!start.value || !!end.value);

const { state: clearState, clearOrRestore } = useUndoable({
  active: () => isActive.value,
  take: () => ({ start: start.value, end: end.value }),
  clear: () => {
    start.value = undefined;
    end.value = undefined;
  },
  restore: (dates) => {
    start.value = dates.start;
    end.value = dates.end;
  },
  changes: [start, end],
});

const summary = computed(() => {
  // The end date, or undefined if in the future
  const effectiveEnd = end.value && (end.value > new Date() ? undefined : end.value);
  if (start.value && effectiveEnd) {
    return formatDateRange(+start.value, +effectiveEnd);
  } else if (start.value) {
    return `After ${formatDate(start.value)}`;
  } else if (effectiveEnd) {
    return `Before ${formatDate(effectiveEnd)}`;
  } else {
    return 'All dates';
  }
});
</script>

<template>
  <UISummarySection
    section="dates"
    icon="date_range"
    heading="Dates"
    :summary="[summary]"
    :isActive
  >
    <template #meta>
      <UIButton
        ghost
        :disabled="clearState === 'initial'"
        :icon="clearState === 'undo' ? 'undo' : 'delete'"
        @click="clearOrRestore"
      >
        <UIMultiText
          :texts="{ clear: 'Clear', undo: 'Undo' }"
          :selected="clearState === 'undo' ? 'undo' : 'clear'"
        />
      </UIButton>
    </template>
    <template #default>
      <div :class="controlsStyle.grid">
        <label>
          <span>Start date</span>
          <UIDateInput v-model="start" name="start" />
        </label>
        <label>
          <span>End date</span>
          <UIDateInput v-model="end" name="end" />
        </label>
      </div>
    </template>
  </UISummarySection>
</template>

<style lang="scss" module>
.noPointer {
  pointer-events: none;

  > * {
    pointer-events: initial;
    margin-inline-end: auto;
  }
}
</style>
