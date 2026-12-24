<script setup lang="ts">
import { ref } from 'vue';

import { useActivityStore } from '@/stores/ActivityStore';

import SegmentedControl from '../segmented-control/SegmentedControl.vue';
import SegmentedControlItem from '../segmented-control/SegmentedControlItem.vue';
import UIVerticalTabContainer from '../ui/tabs/UIVerticalTabContainer.vue';
import controlsStyle from './controls.module.scss';
import LoadControls from './LoadControls.vue';
import SidebarDateFilter from './SidebarDateFilter.vue';
import SidebarDisplayOptions from './SidebarDisplayOptions.vue';
import SidebarFilter from './SidebarFilter.vue';
import SidebarGroupControl from './SidebarGroupControl.vue';
import SidebarSelectionControls from './SidebarSelectionControls.vue';

const start = ref<Date>();
const end = ref<Date>();

const activityStore = useActivityStore();

const loading = ref(false);
</script>

<template>
  <aside :class="$style.sidebarForm">
    <LoadControls v-model:loading="loading" :start :end>
      <div :class="controlsStyle.buttons">
        <SegmentedControl
          v-slot="{ option }"
          v-model="activityStore.useRoutes"
          :class="controlsStyle.segmentedControl"
          :disabled="loading"
        >
          <SegmentedControlItem :option="option(false)"> Activities </SegmentedControlItem>
          <SegmentedControlItem :option="option(true)"> Routes </SegmentedControlItem>
        </SegmentedControl>
      </div>
    </LoadControls>
    <UIVerticalTabContainer v-slot="{ makeTab }">
      <SidebarDateFilter v-model:start="start" v-model:end="end" :tab="makeTab('dates')" />
      <SidebarFilter :tab="makeTab('filter')" />
      <SidebarDisplayOptions :tab="makeTab('display')" />
      <SidebarGroupControl :tab="makeTab('group')" />
      <SidebarSelectionControls :tab="makeTab('selection')" />
    </UIVerticalTabContainer>
  </aside>
</template>

<style module lang="scss">
.sidebarForm {
  // Named so a control at the edge can reach back into it for a wider target
  --form-inline-padding: 1rem;

  padding-inline: var(--form-inline-padding);
  display: flex;
  flex-direction: column;
  gap: 0.5em;

  .controlIconButton {
    margin: 8px;
  }
}
</style>
