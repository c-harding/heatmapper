<script lang="ts">
export const SELECTED_SIDEBAR_ITEM_SELECTOR = 'sidebar-item-selected';
</script>

<script setup lang="ts">
import { type MapItem } from '@strava-heatmapper/shared/interfaces';
import { computed } from 'vue';

import { useSelectionStore } from '@/stores/SelectionStore';
import { cancelTextSelection } from '@/utils/ui';

import MapItemRow from '../map-item/MapItemRow.vue';

const { item } = defineProps<{
  item: MapItem;
}>();

const emit = defineEmits<{
  zoomToSelected: [];
}>();

const selectionStore = useSelectionStore();

const selected = computed(() => selectionStore.selected.has(item.id));

function click(e: MouseEvent): void {
  if (e.detail !== 1) return;

  if (e.shiftKey) cancelTextSelection();

  selectionStore.select(item.id, 'list', e.ctrlKey || e.metaKey, e.shiftKey);
}

function forceSelect(): void {
  cancelTextSelection();
  emit('zoomToSelected');
}
</script>

<template>
  <MapItemRow
    :item
    :class="[
      $style.sidebarItem,
      selected && SELECTED_SIDEBAR_ITEM_SELECTOR,
      selected && $style.selected,
    ]"
    @click="click"
    @dblclick="forceSelect"
  >
    <template v-if="selectionStore.multiSelectionMode" #leading>
      <i
        role="img"
        :aria-label="selected ? 'Selected' : 'Not selected'"
        :class="['material-icons', $style.checkbox]"
        >{{ selected ? 'check_circle_outline' : 'radio_button_unchecked' }}</i
      >
    </template>
  </MapItemRow>
</template>

<style module lang="scss">
.sidebarItem {
  cursor: pointer;

  --row-inline-padding: 8px;

  padding-inline: var(--row-inline-padding);

  &:hover {
    background: var(--background-strong);
  }

  &:has(.checkbox) {
    padding-inline-start: 0;
  }

  .checkbox {
    user-select: none;
    width: 1em;
    overflow: hidden;
    vertical-align: middle;
    align-self: center;
    font-size: 1.5em;
    margin-inline: 4px;
  }

  &.selected {
    background: var(--background-weak);
  }

  &.selected:hover {
    background: var(--background-mid);
  }
}
</style>
