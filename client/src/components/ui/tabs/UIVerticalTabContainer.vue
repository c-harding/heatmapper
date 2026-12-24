<script lang="ts">
import style from './tab.module.scss';

export interface Tab<T extends string> {
  readonly id: T;
  readonly isOpen: boolean;
  /** Shown without its tab, always open */
  readonly bare: boolean;
  setOpen(this: void, isOpen: boolean): void;
  select(this: void): void;
  toggle(this: void): void;
}
</script>

<script setup lang="ts" generic="T extends string">
const { bare = false } = defineProps<{
  /** Show the tabs without the tab column, for a container that holds one, always open */
  bare?: boolean;
}>();

const selected = defineModel<T>();

class TabImpl implements Tab<T> {
  constructor(readonly id: T) {}

  get isOpen() {
    return bare || selected.value === this.id;
  }

  get bare() {
    return bare;
  }

  readonly setOpen = (value: boolean) => {
    if (value) {
      selected.value = this.id;
    } else if (this.isOpen) {
      selected.value = undefined;
    }
  };

  readonly select = () => {
    selected.value = this.id;
  };

  readonly toggle = () => {
    this.setOpen(!this.isOpen);
  };
}

const makeTab = (id: T) => new TabImpl(id);
</script>

<template>
  <div :class="[style.filterGrid, bare && style.bare]">
    <slot :selected="selected" :makeTab="makeTab" />
  </div>
</template>
