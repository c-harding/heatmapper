<!--
  A set of UISummarySections sharing one expansion: collapsed, each contributes a summary line and
  the block is one control; expanded, each shows its heading and contents. Pressing a line expands
  the block and scrolls to that section.
-->
<script lang="ts">
import { type InjectionKey, type Ref } from 'vue';

export interface SummaryGroup {
  /** Whether the sections are showing their contents rather than their summaries. */
  readonly expanded: Readonly<Ref<boolean>>;
}

export const summaryGroupToken: InjectionKey<SummaryGroup> = Symbol('UISummaryGroup');

/** Marks both a summary line and the section it belongs to, so one can scroll to the other. */
export const SECTION_ATTRIBUTE = 'data-summary-section';
</script>

<script setup lang="ts">
import { nextTick, provide, readonly, ref } from 'vue';

import UIIcon from '../UIIcon.vue';
import style from './summary.module.scss';

const expanded = defineModel<boolean>('expanded', { default: false });

provide(summaryGroupToken, { expanded: readonly(expanded) });

const root = ref<HTMLElement>();

async function expand(section: string | undefined) {
  expanded.value = true;
  if (!section) return;
  await nextTick();
  root.value
    ?.querySelector(`[${SECTION_ATTRIBUTE}="${section}"]`)
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** The lines are plain markup, so which one was pressed comes back off the DOM. */
function onClick(event: MouseEvent) {
  if (expanded.value) return;
  const line = (event.target as Element | null)?.closest(`[${SECTION_ATTRIBUTE}]`);
  void expand(line?.getAttribute(SECTION_ATTRIBUTE) ?? undefined);
}

function onKeydown(event: KeyboardEvent) {
  if (expanded.value || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  void expand(undefined);
}
</script>

<template>
  <div ref="root" :class="[style.uiSummaryGroup, expanded && style.isExpanded]">
    <!-- Kept out of the block below: a click reaching both would collapse and re-expand. -->
    <button
      v-show="expanded"
      type="button"
      :class="style.stub"
      aria-expanded="true"
      @click="expanded = false"
    >
      <UIIcon :class="style.stubIcon" icon="expand_less" aria-hidden="true" inline />
      <span :class="style.headLabel">Controls</span>
    </button>

    <!--
      A button role rather than a button: a button may not contain the sections' markup, and a v-if
      around them would unmount the form on every collapse, losing the filter's undo history.
    -->
    <div
      :class="style.lines"
      :role="expanded ? undefined : 'button'"
      :tabindex="expanded ? undefined : 0"
      :aria-expanded="expanded ? undefined : false"
      @click="onClick"
      @keydown="onKeydown"
    >
      <span v-show="!expanded" :class="style.chevronRow">
        <UIIcon :class="style.chevron" icon="expand_more" aria-hidden="true" inline />
        <span :class="style.headLabel">Controls</span>
      </span>
      <slot />
    </div>
  </div>
</template>
