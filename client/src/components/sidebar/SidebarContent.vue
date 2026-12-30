<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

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

const DEFAULT_AVG_ITEM_HEIGHT = 44;
const HEIGHT_SAMPLE_SIZE = 30;
const MAX_SCAN_ROWS = 50;

const avgItemHeight = ref(DEFAULT_AVG_ITEM_HEIGHT);

let measureFrame: number | undefined;
let lastMeasuredWidth = 0;

function isRowLaidOut(row: HTMLElement): boolean {
  // `checkVisibility({ contentVisibilityAuto: true })` returns false for descendants of a skipped
  // element, not for the element carrying `content-visibility: auto` itself.
  const target = row.firstElementChild ?? row;
  return typeof target.checkVisibility === 'function'
    ? target.checkVisibility({ contentVisibilityAuto: true })
    : true;
}

function measureAvgItemHeight() {
  const container = sidebarItemListRef.value;
  if (!container) return;

  const sample: HTMLElement[] = [];
  const scroller = container.closest<HTMLElement>('[data-sidebar-scroller]');

  // If scrolled into the middle of a large list, anchor on a visible row in the viewport so we
  // do not scan thousands of skipped rows from the top.
  if (scroller) {
    const rect = scroller.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const anchor = hit?.closest<HTMLElement>('.sidebar-item-list > *');
    if (anchor && container.contains(anchor)) {
      let cur: Element | null = anchor;
      while (cur instanceof HTMLElement && sample.length < HEIGHT_SAMPLE_SIZE) {
        if (!isRowLaidOut(cur)) break;
        sample.push(cur);
        cur = cur.nextElementSibling;
      }
      cur = anchor.previousElementSibling;
      while (cur instanceof HTMLElement && sample.length < HEIGHT_SAMPLE_SIZE) {
        if (!isRowLaidOut(cur)) break;
        sample.push(cur);
        cur = cur.previousElementSibling;
      }
    }
  }

  if (sample.length === 0) {
    const rows = container.querySelectorAll<HTMLElement>('.sidebar-item-list > *');
    const limit = Math.min(rows.length, MAX_SCAN_ROWS);
    for (let i = 0; i < limit && sample.length < HEIGHT_SAMPLE_SIZE; i += 1) {
      const row = rows[i];
      if (!isRowLaidOut(row)) {
        if (sample.length > 0) break;
        continue;
      }
      sample.push(row);
    }
  }

  let total = 0;
  let count = 0;
  for (const row of sample) {
    const height = row.getBoundingClientRect().height;
    if (height > 0) {
      total += height;
      count += 1;
    }
  }

  if (count > 0) {
    avgItemHeight.value = Math.round((total / count) * 10) / 10;
  }
}

function scheduleMeasure() {
  if (measureFrame !== undefined) return;
  measureFrame = requestAnimationFrame(() => {
    measureFrame = undefined;
    measureAvgItemHeight();
  });
}

let resizeObserver: ResizeObserver | undefined;

onMounted(() => {
  const container = sidebarItemListRef.value;
  if (!container) return;
  lastMeasuredWidth = Math.round(container.getBoundingClientRect().width);
  resizeObserver = new ResizeObserver((entries) => {
    const width = Math.round(entries[0]?.contentRect.width ?? 0);
    // Width changes wrap names and stack dates; ignore height changes to avoid a feedback loop.
    if (width > 0 && width !== lastMeasuredWidth) {
      lastMeasuredWidth = width;
      scheduleMeasure();
    }
  });
  resizeObserver.observe(container);
  scheduleMeasure();
});

onBeforeUnmount(() => {
  if (measureFrame !== undefined) cancelAnimationFrame(measureFrame);
  resizeObserver?.disconnect();
});

watch(
  [
    () => selectionStore.visibleItems.length,
    () => activityStore.useRoutes,
    () => activityStore.groupLevel,
    () => activityStore.filterFields.size,
    areAllExpanded,
  ],
  async () => {
    await nextTick();
    scheduleMeasure();
  },
);

const stickyTotals = computed(() => totals.value.showSelected || !!activityStore.groupLevel);

const statsHeight = 50;
const groupHeight = 50;

useStickyHeader(
  computed(
    () => (stickyTotals.value ? statsHeight : 0) + (activityStore.groupLevel ? groupHeight : 0),
  ),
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
    <SidebarForm />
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
    <div ref="sidebarItemListRef" :style="{ '--avg-item-height': `${avgItemHeight}px` }">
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
