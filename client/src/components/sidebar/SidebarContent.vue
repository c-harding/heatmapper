<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import { provideExpandableGroups } from '@/services/useExpandableGroups';
import useStickyHeader from '@/services/useStickyHeader';
import { useActivityStore } from '@/stores/ActivityStore';
import { useSelectionStore } from '@/stores/SelectionStore';
import { combineStats } from '@/utils/stats';

import UIIcon from '../ui/UIIcon.vue';
import SidebarCredits from './SidebarCredits.vue';
import SidebarForm from './SidebarForm.vue';
import SidebarGroup from './SidebarGroup.vue';
import SidebarItemCount from './SidebarItemCount.vue';
import SidebarItemList from './SidebarItemList.vue';
import SidebarItemStats from './SidebarItemStats.vue';

const emit = defineEmits<{
  zoomToSelected: [];
  scrollToSelected: [];
}>();

const activityStore = useActivityStore();
const selectionStore = useSelectionStore();

const expandableGroups = provideExpandableGroups();
const areAllExpanded = expandableGroups.areAllExpanded;

const totals = computed(() =>
  combineStats(selectionStore.visibleItems, selectionStore.selectedItems),
);

const sidebarItemListRef = ref<HTMLElement>();

/** Held here rather than in the form, because the totals below it pin differently while it is. */
const formExpanded = ref(false);

const stickyTotals = computed(() => totals.value.showSelected || !!activityStore.groupLevel);

const statsHeight = 50;
const groupHeight = 50;

useStickyHeader(
  computed(
    () => (stickyTotals.value ? statsHeight : 0) + (activityStore.groupLevel ? groupHeight : 0),
  ),
);

watch(selectionStore.selected, async (selected) => {
  if (selectionStore.updateSource === 'map' && !selectionStore.multiSelectionMode) {
    if (selected.size !== 0) {
      // Picking something on the map is asking to see it, and the controls are in the way
      formExpanded.value = false;
    }
    await nextTick();
    emit('scrollToSelected');
  }
});
</script>

<template>
  <div :class="$style.sidebarContent">
    <SidebarForm v-model:expanded="formExpanded" />
    <div
      v-if="selectionStore.visibleItems?.length"
      :class="[
        $style.sidebarTotalsContainer,
        stickyTotals && $style.stickyTop,
        formExpanded && $style.stickyBottom,
      ]"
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
        <SidebarItemCount
          :class="{ [$style.saidAbove]: !formExpanded && totals.showSelected }"
          :counts="totals"
        />
        <SidebarItemStats :item="totals" />
      </div>
    </div>
    <div ref="sidebarItemListRef">
      <template v-if="activityStore.groupLevel">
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
  background-color: var(--background-full);
  z-index: 2;

  // Pinned to whichever edge the scroll runs past: the top while the list scrolls under it
  &.stickyTop {
    position: sticky;
    top: 0;
  }

  // and the bottom while the controls are open, so the totals answer as the filters change
  &.stickyBottom {
    position: sticky;
    bottom: 0;
  }
}

// The block states the same count two lines up while it is closed
.saidAbove {
  visibility: hidden;
}

.sidebarTotals {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.25em;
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
