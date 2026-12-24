<script setup lang="ts">
import { computed, ref, useId } from 'vue';

import { useExpandableGroup } from '@/services/useExpandableGroups';
import useStickyHeader from '@/services/useStickyHeader';
import { type MapItemGroup } from '@/stores/ActivityStore';
import { useSelectionStore } from '@/stores/SelectionStore';
import { cancelTextSelection } from '@/utils/ui';

import UIIcon from '../ui/UIIcon.vue';
import { SELECTED_SIDEBAR_ITEM_SELECTOR } from './SidebarItem.vue';
import SidebarItemCount from './SidebarItemCount.vue';
import SidebarItemList from './SidebarItemList.vue';
import SidebarItemStats from './SidebarItemStats.vue';

const { group } = defineProps<{ group: MapItemGroup }>();

const selectionStore = useSelectionStore();

const emit = defineEmits<{
  zoomToSelected: [];
}>();

defineSlots<{
  /** In place of the group's date */
  name?: () => unknown;
  /** Beside the name, without being part of the label it gives the expand button */
  afterName?: () => unknown;
  /** Controls at the end of the header */
  actions?: () => unknown;
  /** Under the header, whether or not the items are shown */
  below?: () => unknown;
  /** Above the items, while they are shown */
  details?: () => unknown;
}>();

const isExpanded = useExpandableGroup();

const nameId = useId();

const allSelected = computed(() =>
  group.items.every((item) => selectionStore.selected.has(item.id)),
);
const someSelected = computed(() =>
  group.items.some((item) => selectionStore.selected.has(item.id)),
);

const checkboxIcon = computed(() => {
  if (!selectionStore.multiSelectionMode) {
    return undefined;
  } else if (allSelected.value) {
    return { icon: 'check_circle_outline', label: 'All selected' };
  } else if (someSelected.value) {
    return { icon: 'remove_circle_outline', label: 'Some selected' };
  } else {
    return { icon: 'radio_button_unchecked', label: 'None selected' };
  }
});

const groupRef = ref<HTMLDivElement>();
const headerRef = ref<HTMLDivElement>();

const { heightPx: stickyHeaderHeightPx } = useStickyHeader();

function toggleExpanded() {
  if (isExpanded.value) {
    // When closing, scroll up if necessary so that the folded entry is still visible
    if (groupRef.value && headerRef.value && groupRef.value.offsetTop < headerRef.value.offsetTop) {
      groupRef.value?.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
  }
  isExpanded.value = !isExpanded.value;
}

function forceSelect(): void {
  cancelTextSelection();
  emit('zoomToSelected');
}

function clickGroup(e: MouseEvent) {
  if (e.detail !== 1) return;

  if (e.shiftKey) cancelTextSelection();

  const ids = group.items.map((item) => item.id);

  selectionStore.select(ids, 'list', e.ctrlKey || e.metaKey, e.shiftKey);
}
</script>

<template>
  <div
    ref="groupRef"
    role="group"
    :aria-labelledby="nameId"
    :class="[
      $style.sidebarGroup,
      allSelected && $style.allSelected,
      !allSelected && someSelected && $style.someSelected,
    ]"
  >
    <div
      ref="headerRef"
      :class="[
        $style.sidebarGroupHeader,
        // Folded, it stands for its rows when scrolling to the selection
        !isExpanded && someSelected && SELECTED_SIDEBAR_ITEM_SELECTOR,
      ]"
      @click="clickGroup($event)"
      @dblclick="forceSelect()"
    >
      <UIIcon
        v-if="checkboxIcon"
        :class="$style.checkbox"
        :icon="checkboxIcon.icon"
        :label="checkboxIcon.label"
        inline
      />
      <button
        type="button"
        :class="$style.expandButton"
        :aria-labelledby="nameId"
        :aria-expanded="isExpanded"
        @click.stop.prevent="toggleExpanded"
        @dblclick.stop
      >
        <UIIcon icon="keyboard_arrow_right" :rotation="isExpanded ? 90 : 0" />
      </button>
      <div :class="$style.sidebarGroupInfo">
        <div :class="$style.sidebarGroupHeaderNameRow">
          <div :id="nameId" :class="$style.sidebarGroupHeaderName">
            <slot name="name">{{ group.date }}</slot>
          </div>
          <slot name="afterName" />
        </div>
        <SidebarItemCount :counts="group.stats" />
        <SidebarItemStats :item="group.stats" />
      </div>
      <slot name="actions" />
    </div>
    <slot name="below" />
    <Transition>
      <div v-if="isExpanded" :class="$style.sidebarGroupItems">
        <!-- One child, as the rows animate open around it -->
        <div>
          <slot name="details" />
          <SidebarItemList :items="group.items" @zoom-to-selected="emit('zoomToSelected')" />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style module lang="scss">
.sidebarGroup {
  &:has(> :where(.sidebarGroupHeader:hover)) {
    &,
    & > .sidebarGroupHeader {
      background-color: var(--background-strong);
    }
  }

  &.someSelected > .sidebarGroupHeader {
    background-color: var(--background-strong);
  }

  &.allSelected > .sidebarGroupHeader {
    background-color: var(--background-weak);
  }
}

.expandButton {
  all: unset;
  cursor: pointer;

  &:focus-visible {
    outline: revert;
  }
}

.sidebarGroupHeader {
  position: sticky;
  cursor: pointer;
  top: calc(v-bind('stickyHeaderHeightPx') - var(--group-height));
  height: var(--group-height);
  background-color: var(--background-full);
  z-index: 1;

  display: flex;
  min-height: max(36px, var(--tap-min));
  align-items: center;

  > .sidebarGroupInfo {
    flex: 1;
    min-width: 0;
    // The stats list reaches past its end, by its trimmed trailing separator
    overflow-x: clip;
    display: flex;
    flex-direction: column;
  }

  .checkbox {
    font-size: 21px;
    margin-inline-start: 4px;
  }
}

.sidebarGroupHeaderNameRow {
  display: flex;
  align-items: center;
  min-width: 0;
}

.sidebarGroupHeaderName {
  min-width: 0;
}

.sidebarGroup:not(:first-child) {
  margin-top: 1em;
}

.sidebarGroupItems {
  display: grid;
  grid-template-rows: 1fr;
  overflow: hidden;

  > * {
    overflow: hidden;
    align-self: start;
  }

  &:global(.v-enter-active),
  &:global(.v-leave-active) {
    transition: grid-template-rows var(--transition-speed) ease-in-out;
  }

  &:global(.v-enter-from),
  &:global(.v-leave-to) {
    grid-template-rows: 0fr;
  }
  &:global(.v-enter-to),
  &:global(.v-leave-from) {
    grid-template-rows: 1fr;
  }
}
</style>
