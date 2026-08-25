<!--
  One section of a UISummaryGroup, in whichever shape the group is in: a summary line, or a heading
  with its contents below. Both carry the section name, so pressing a line can scroll to it.
-->
<script setup lang="ts">
import { computed, inject, useId } from 'vue';

import UIIcon from '../UIIcon.vue';
import UIUnbrokenList from '../UIUnbrokenList.vue';
import style from './summary.module.scss';
import { SECTION_ATTRIBUTE, summaryGroupToken } from './UISummaryGroup.vue';

const {
  summary: rawSummary,
  summaryEmpty,
  isActive = false,
} = defineProps<{
  /** Distinguishes this section within its group; not a DOM id. */
  section: string;
  icon?: string;
  heading: string;
  summary?: string | string[];
  summaryEmpty?: string;
  /** True when the section holds something other than its default. */
  isActive?: boolean;
}>();

defineSlots<{
  default(): unknown;
  /** Controls acting on the section as a whole. Expanded only: a line may not hold controls. */
  meta(): unknown;
}>();

const group = inject(summaryGroupToken);

if (!group) {
  throw new Error('UISummarySection must be used inside a UISummaryGroup');
}

const { expanded } = group;

const headingId = useId();

const summary = computed(() =>
  typeof rawSummary === 'string'
    ? { items: [], fallback: rawSummary }
    : { items: rawSummary, fallback: summaryEmpty },
);
</script>

<template>
  <span
    v-if="!expanded"
    :class="[style.line, isActive && style.active]"
    v-bind="{ [SECTION_ATTRIBUTE]: section }"
  >
    <UIIcon :class="style.lineIcon" :icon aria-hidden="true" inline />
    <span :class="style.lineText"
      ><b>{{ heading }}</b>
      <!-- An interpolated space, since the compiler drops whitespace holding a line break -->
      {{ ' ' }}
      <span :class="style.summary"
        ><UIUnbrokenList :items="summary.items">{{ summary.fallback }}</UIUnbrokenList></span
      ></span
    >
  </span>

  <section
    v-else
    :class="[style.section, isActive && style.active]"
    :aria-labelledby="headingId"
    v-bind="{ [SECTION_ATTRIBUTE]: section }"
  >
    <div :class="style.sectionHeader">
      <UIIcon :class="style.headerIcon" :icon aria-hidden="true" inline />
      <div :class="style.headerText">
        <h3 :id="headingId" :class="style.headerHeading">{{ heading }}</h3>
        <span :class="style.headerMeta"><slot name="meta" /></span>
      </div>
    </div>
    <div :class="style.sectionBody"><slot /></div>
  </section>
</template>
