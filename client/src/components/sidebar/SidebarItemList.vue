<script setup lang="ts">
import { type MapItem } from '@strava-heatmapper/shared/interfaces';

import SidebarItem from './SidebarItem.vue';

defineProps<{ items: readonly MapItem[] }>();

const emit = defineEmits<{
  zoomToSelected: [];
}>();
</script>

<template>
  <div :class="['sidebar-item-list', $style.sidebarItemList]">
    <SidebarItem
      v-for="item of items"
      :key="item.id"
      :item
      @zoom-to-selected="emit('zoomToSelected')"
    />
  </div>
</template>

<style module lang="scss">
.sidebarItemList > * {
  // Skip layout and paint for off-screen rows while keeping the DOM intact for find-in-page and
  // scrollToSelected. `auto` lets the browser remember each row's wrapped height once rendered.
  // Subtract vertical padding because `contain-intrinsic-block-size` sets the content-box size.
  content-visibility: auto;
  contain-intrinsic-block-size: auto
    calc(var(--avg-item-height, 44px) - 2 * var(--row-block-padding, 2px));
}
</style>
