<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import { provideExpandableGroups } from '@/services/useExpandableGroups';
import useStickyHeader from '@/services/useStickyHeader';
import { useActivityStore } from '@/stores/ActivityStore';
import { useNetworkStore } from '@/stores/NetworkStore';
import { useSelectionStore } from '@/stores/SelectionStore';
import { combineStats } from '@/utils/stats';

import ClusterGroup from '../network/ClusterGroup.vue';
import NetworkForm from '../network/NetworkForm.vue';
import UIIcon from '../ui/UIIcon.vue';
import SidebarCredits from './SidebarCredits.vue';
import SidebarForm from './SidebarForm.vue';
import SidebarGroup from './SidebarGroup.vue';
import SidebarItemCount from './SidebarItemCount.vue';
import SidebarItemList from './SidebarItemList.vue';
import SidebarItemStats from './SidebarItemStats.vue';

const { network = false } = defineProps<{
  /** Whether to show the network page's clusters in place of the activities */
  network?: boolean;
}>();

const emit = defineEmits<{
  zoomToSelected: [];
  scrollToSelected: [];
}>();

const activityStore = useActivityStore();
const selectionStore = useSelectionStore();
const networkStore = useNetworkStore();

const expandableGroups = provideExpandableGroups();
const areAllExpanded = expandableGroups.areAllExpanded;

const totals = computed(() =>
  combineStats(selectionStore.visibleItems, selectionStore.selectedItems),
);

const sidebarItemListRef = ref<HTMLElement>();

const grouped = computed(() => network || !!activityStore.groupLevel);

const stickyTotals = computed(() => totals.value.showSelected || grouped.value);

const statsHeight = 50;
const groupHeight = 50;

useStickyHeader(
  computed(() => (stickyTotals.value ? statsHeight : 0) + (grouped.value ? groupHeight : 0)),
);

watch(selectionStore.selected, async () => {
  if (selectionStore.updateSource === 'map' && !selectionStore.multiSelectionMode) {
    await nextTick();
    emit('scrollToSelected');
  }
});
</script>

<template>
  <div :class="$style.sidebarContent">
    <NetworkForm v-if="network" />
    <SidebarForm v-else />
    <div
      v-if="selectionStore.visibleItems?.length"
      :class="[$style.sidebarTotalsContainer, stickyTotals && $style.stickyTotals]"
    >
      <button
        v-if="expandableGroups.hasGroups.value"
        type="button"
        :class="$style.controlIconButton"
        :aria-label="areAllExpanded ? 'Collapse all' : 'Expand all'"
        @click.stop.prevent="
          expandableGroups.setAllExpanded(!expandableGroups.areAllExpanded.value)
        "
      >
        <UIIcon icon="keyboard_double_arrow_right" :rotation="areAllExpanded ? 90 : 0" />
      </button>
      <div :class="$style.sidebarTotals">
        <SidebarItemCount :counts="totals" />
        <SidebarItemStats :item="totals" />
      </div>
    </div>
    <div ref="sidebarItemListRef">
      <template v-if="network">
        <ClusterGroup
          v-for="cluster of networkStore.clusters"
          :key="cluster.id ?? 'disconnected'"
          :cluster
          @zoom-to-selected="emit('zoomToSelected')"
        />
        <p v-if="networkStore.clusters.some(({ suggestion }) => suggestion)" :class="$style.credit">
          Suggested names from
          <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a>
        </p>
      </template>
      <template v-else-if="activityStore.groupLevel">
        <SidebarGroup
          v-for="group of selectionStore.visibleGroupedItems"
          :key="group.date"
          :group
          @zoom-to-selected="emit('zoomToSelected')"
        />
      </template>
      <SidebarItemList
        v-else
        :items="selectionStore.visibleItems"
        @zoom-to-selected="emit('zoomToSelected')"
      />
    </div>

    <SidebarCredits />
  </div>
</template>

<style module lang="scss">
.sidebarContent {
  flex: 1;
  padding-block: 1em;
  display: flex;
  flex-direction: column;
  gap: 1em;

  --group-height: calc(v-bind(groupHeight) * 1px);
}

.sidebarTotalsContainer {
  display: flex;
  flex-direction: row;
  padding-inline: 1em;
  height: calc(v-bind(statsHeight) * 1px);
  margin-block: -1em;
  top: 0;
  background-color: var(--background-full);
  z-index: 2;

  &.stickyTotals {
    position: sticky;
  }
}

.sidebarTotals {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.25em;
}

.credit {
  margin: 0.5em 1em 0;
  font-size: 0.8em;
  color: var(--color-mid);

  a {
    color: inherit;
  }
}

.controlIconButton {
  all: unset;
  cursor: pointer;
  margin-block: auto;
  margin-inline-start: -1em;

  &:focus-visible {
    outline: revert;
  }
}
</style>
