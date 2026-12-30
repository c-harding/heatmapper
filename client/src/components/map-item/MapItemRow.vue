<script setup lang="ts">
import { type MapItem } from '@strava-heatmapper/shared/interfaces';
import { computed, ref } from 'vue';

import { useActivityStore } from '@/stores/ActivityStore';
import { type FilterModel } from '@/types/FilterModel';
import config from '@/utils/config';
import { formatFullDateTime, formatSplitDate } from '@/utils/numberFormat';

import { formatItemStats } from '../sidebar/SidebarItemStats.vue';
import StatsList, { type StatIcon } from '../sidebar/StatsList.vue';
import StravaEmoji from '../strava-symbol/StravaEmoji.vue';
import StravaIcon from '../strava-symbol/StravaIcon.vue';

const activityStore = useActivityStore();

// This conditional must be in the component rather than the template, so that tree-shaking works
const StravaActivitySymbol = config.USE_STRAVA_ICONS ? StravaIcon : StravaEmoji;
const useTextLink = !config.USE_STRAVA_ICONS;

const { item } = defineProps<{
  item: MapItem;
}>();

const nameElement = ref<HTMLElement>();

const clippedName = ref<string>();

// Read on hover rather than on render, so a list of thousands does not measure every row
function checkNameClipped() {
  const element = nameElement.value;
  if (!element) return;

  // Measured against itself unclamped: the trim leaves scrollHeight above clientHeight even when
  // every line fits, so the two cannot be compared directly
  const clamped = element.clientHeight;
  element.style.maxHeight = 'none';
  const full = element.clientHeight;
  element.style.maxHeight = '';

  clippedName.value = full > clamped ? item.name : undefined;
}

const startDate = computed(() => (!item.route && item.localDate) || item.date);

const dateString = computed(() => formatSplitDate(startDate.value));

const fullDate = computed(() => formatFullDateTime(startDate.value));

// Only show device if not a route and device is in the required attribution list
const device = computed(() => {
  if (item.route) {
    return undefined;
  } else if (activityStore.filterFields.has('device')) {
    return item.device;
  } else if (config.ATTRIBUTION.some((brand) => item.device?.startsWith(brand))) {
    return item.device;
  } else {
    return undefined;
  }
});

type TypedKeyOf<T extends object, V> = Exclude<
  {
    [K in keyof T]: T[K] extends V ? K : never;
  }[keyof T],
  undefined
>;

// Show an icon for boolean filter fields if the filter is enabled but not set
function booleanIcon<T extends MapItem>(
  item: T,
  key: TypedKeyOf<FilterModel, boolean | undefined> & keyof T,
  trueIcon: StatIcon | undefined,
  falseIcon: StatIcon | undefined,
): StatIcon | undefined {
  const iconNeeded =
    activityStore.filterFields.has(key) &&
    item[key] !== undefined &&
    activityStore.filterModel[key] === undefined;
  if (!iconNeeded) return undefined;
  return item[key] ? trueIcon : falseIcon;
}

const stats = computed(() => formatItemStats(item));

const statsIcons = computed(() =>
  [
    !item.route && booleanIcon(item, 'isCommute', { icon: 'work', label: 'Commute' }, undefined),
    booleanIcon(item, 'isPrivate', { icon: 'lock', label: 'Private' }, undefined),
  ].filter((icon): icon is StatIcon => !!icon),
);

const stravaUrl = computed(() =>
  item.route
    ? `https://www.strava.com/routes/${item.id}`
    : `https://www.strava.com/activities/${item.id}`,
);
</script>

<template>
  <div :class="[$style.mapItemRow, device && $style.hasDevice]">
    <div v-if="$slots.leading" :class="$style.leading">
      <slot name="leading" />
    </div>
    <StravaActivitySymbol :class="$style.stravaIcon" :sportType="item.type" />
    <div :class="$style.info">
      <div
        ref="nameElement"
        :class="$style.name"
        :title="clippedName"
        @pointerenter="checkNameClipped"
        v-text="item.name"
      />
      <div v-if="device" :class="$style.device" v-text="device" />
      <div :class="$style.stats">
        <StatsList :stats :icons="statsIcons" />
      </div>
    </div>
    <div :class="$style.date" :title="fullDate" v-text="dateString.join('\n')" />
    <a
      :href="stravaUrl"
      target="_blank"
      title="View in Strava"
      :class="[$style.link, useTextLink && $style.textLink]"
      @click.stop
    >
      <span :class="$style.mark">
        <template v-if="useTextLink">
          View on
          <br />
          Strava
        </template>
        <img v-else src="@/assets/strava.png" alt="" />
      </span>
    </a>
  </div>
</template>

<style module lang="scss">
@use '../../styles/typography' as typography;

.mapItemRow {
  container: map-item-row / inline-size;

  font-size: 14px;
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto auto;
  grid-template-rows: auto min-content;
  grid-template-areas:
    'leading icon info  date link'
    'leading icon stack .    link';
  align-items: center;
  box-sizing: border-box;
  min-height: max(36px, var(--tap-min));
  --row-block-padding: 2px;
  padding-block: var(--row-block-padding);

  .leading {
    grid-area: leading;
    display: flex;
    align-items: center;
  }

  .link {
    $size: 1.5em;
    grid-area: link;
    align-self: stretch;
    width: $size;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: center;

    padding-inline-end: var(--row-inline-padding, 0px);
    margin-inline-end: calc(-1 * var(--row-inline-padding, 0px));
    padding-block: var(--row-block-padding, 0px);
    margin-block: calc(-1 * var(--row-block-padding, 0px));

    .mark {
      display: block;
      // On the mark rather than the link, as a rounded link would lose its corners from the target
      border-radius: var(--control-border-radius);

      > img {
        display: block;
        width: $size;
        height: $size;
      }
    }

    // In colour when focused too, as the greyscale would also grey its focus ring
    &:not(:hover, :focus-visible) {
      filter: grayscale(100%);
    }

    // Around the logo or text, as the link reaches into the row's padding to the sidebar's edge.
    // Only the style is moved: the colour stays the browser's, which on the mark would be its text's.
    &:focus-visible {
      outline-style: none;

      .mark {
        outline-style: auto;
        outline-color: inherit;
        outline-offset: 2px;
      }
    }

    &.textLink {
      text-align: center;
      width: auto;
      font-size: 0.6rem;
      color: var(--bold-color);
    }
  }

  // margin instead of gap, so that empty areas take up no space
  > :not(:last-child) {
    margin-inline-end: 4px;
  }

  &.hasDevice {
    // Increase the height to accommodate the device information
    min-height: max(49px, var(--tap-min));
  }

  .stravaIcon {
    grid-area: icon;
    margin-inline-end: 8px;
  }

  .name {
    display: block;
    overflow-wrap: anywhere;

    @include typography.optical-centre($lines: 3);
  }

  .device {
    font-size: 0.75em;
    color: var(--color-mid);

    @include typography.optical-centre;
  }

  .info {
    grid-area: info;
    display: flex;
    flex-direction: column;
  }

  .stats {
    display: flex;
  }

  .date {
    grid-area: date;
    font-size: 0.75em;
    text-align: end;
    white-space: pre-line;

    @include typography.optical-centre;
  }

  @container map-item-row (width < 15rem) {
    .date {
      grid-area: stack;
      text-align: start;
      white-space: normal;
    }
  }
}
</style>
