<script setup lang="ts">
import { computed } from 'vue';

export interface StatIcon {
  icon: string;
  label: string;
}

const { stats, icons } = defineProps<{
  stats: (string | undefined)[];
  icons?: StatIcon[];
}>();

const filteredStats = computed(() => stats.filter(Boolean));
</script>

<template>
  <div :class="$style.statsList">
    <div v-for="(stat, i) of filteredStats" :key="i" :class="$style.stat">{{ stat }}</div>
    <i
      v-for="({ icon, label }, i) of icons"
      :key="`icon-${i}`"
      role="img"
      :aria-label="label"
      :class="['material-icons', $style.statIcon]"
      >{{ icon }}</i
    >
  </div>
</template>

<style module lang="scss">
@use '../../styles/typography' as typography;

.statsList {
  font-size: 0.75em;
  display: block;
  position: relative;
  // Not hidden: that would make the block axis a scroll container, which the trim gives something
  // to scroll
  overflow-x: clip;

  $separator-spacing: 0.75em;
  margin-inline-end: -$separator-spacing;

  @include typography.optical-centre;

  > .stat {
    display: inline-block;
    padding-inline-start: $separator-spacing;
    text-indent: -$separator-spacing;

    &:not(:last-of-type) {
      margin-inline-end: $separator-spacing;
    }

    &::before {
      display: inline-block;
      text-indent: 0;
      text-align: center;
      content: '•';
      margin-inline-start: -$separator-spacing;
      width: $separator-spacing;
      pointer-events: none;
    }
  }

  .statIcon {
    user-select: none;
    width: 1em;
    overflow: hidden;
    vertical-align: middle;
    align-self: center;
    font-size: 1em;
    margin-inline-start: 0.25em;
  }
}
</style>
