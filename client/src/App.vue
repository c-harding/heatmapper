<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import MapView from './components/map/MapView.vue';
import SelectionCard from './components/map/SelectionCard.vue';
import CollapsibleSidebar from './components/sidebar/CollapsibleSidebar.vue';
import SidebarContent from './components/sidebar/SidebarContent.vue';
import { SELECTED_SIDEBAR_ITEM_SELECTOR } from './components/sidebar/SidebarItem.vue';
import { useActivityStore } from './stores/ActivityStore';
import { useSelectionStore } from './stores/SelectionStore';

const { routes: routesInUrl = false } = defineProps<{ routes: boolean }>();

const router = useRouter();

const map = ref<typeof MapView>();

const activityStore = useActivityStore();

const selectionStore = useSelectionStore();

watch(
  [() => routesInUrl],
  ([routesInUrl]) => {
    if (activityStore.useRoutes !== routesInUrl) activityStore.useRoutes = routesInUrl;
  },
  { immediate: true },
);
watch([() => activityStore.useRoutes], ([useRoutes]) => {
  if (!useRoutes && routesInUrl) {
    router.push({ path: '/' });
  } else if (useRoutes && !routesInUrl) {
    router.replace({ path: '/routes' });
  }
});

const center = ref({ lat: 51.5, lng: -0.1 });

const zoom = ref(8);

const minimised = ref(false);

const showSelectionCard = computed(
  () => minimised.value && selectionStore.selectedItems.length > 0,
);

function zoomToSelected(): void {
  map.value?.zoomToSelection();
}

function unfold() {
  minimised.value = false;
  // Mid-slide the row is half on screen, but it should be in place before the sidebar arrives
  scrollToSelected('instant');
}

let scrollFollowUp: number | undefined;

// A scroll nobody can see is only a delay, and opening the sidebar during it catches the tail, so
// animate it only while some of the row is on screen. `minimised` cannot answer that: it flips
// when the slide starts, not when it ends. Long jumps across skipped `content-visibility: auto`
// rows also use an instant scroll with a next-frame correction, because smooth `scrollIntoView`
// computes its target once and lands short as revealed rows take their real height
// (csswg-drafts#9833).
function scrollToSelected(behavior?: ScrollBehavior) {
  if (scrollFollowUp !== undefined) {
    cancelAnimationFrame(scrollFollowUp);
    scrollFollowUp = undefined;
  }

  const el = document.querySelector(`.${SELECTED_SIDEBAR_ITEM_SELECTOR}`);
  if (!el) return;

  const rect = el.getBoundingClientRect();
  const scroller = el.closest<HTMLElement>('[data-sidebar-scroller]');
  const scrollerRect = scroller?.getBoundingClientRect();
  // A row inside a skipped `content-visibility: auto` group has an empty rect until revealed.
  const skipped = rect.width === 0 && rect.height === 0;
  const far =
    skipped ||
    !scroller ||
    !scrollerRect ||
    Math.abs(rect.top - scrollerRect.top) > scroller.clientHeight * 2;
  const showing = skipped
    ? scrollerRect
      ? Math.min(scrollerRect.right, window.innerWidth) - Math.max(scrollerRect.left, 0)
      : 0
    : Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);

  el.scrollIntoView({
    block: 'nearest',
    behavior: behavior ?? (showing > 0 && !far ? 'smooth' : 'instant'),
  });
  if (far) {
    scrollFollowUp = requestAnimationFrame(() => {
      scrollFollowUp = undefined;
      if (el.isConnected && el.classList.contains(SELECTED_SIDEBAR_ITEM_SELECTOR)) {
        el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    });
  }
}

defineExpose({ mapItems: activityStore.mapItems });
</script>

<template>
  <div id="app">
    <CollapsibleSidebar v-model:minimised="minimised" @scroll-down="scrollToSelected()">
      <SidebarContent @zoom-to-selected="zoomToSelected" @scroll-to-selected="scrollToSelected" />
    </CollapsibleSidebar>
    <Suspense>
      <MapView
        ref="map"
        v-model:center="center"
        v-model:zoom="zoom"
        :minimisedSidebar="minimised"
        :cardShown="showSelectionCard"
      >
        <template #bottom>
          <SelectionCard @unfold="unfold()" />
        </template>
      </MapView>
    </Suspense>
  </div>
</template>

<style>
html,
body {
  height: 100%;
  overflow: hidden;
  margin: 0;
}
#app {
  height: 100%;
  display: flex;
  align-items: stretch;
  flex-direction: row;

  isolation: isolate;
}

a[href] {
  color: var(--link-color);
}

:root {
  --color-full: #222;
  --color-strong: #333;
  --color-mid: #5a5a5a;
  --color-weak: #808080;
  --background-weak: #ccc;
  --background-mid: #ddd;
  --background-strong: #eee;
  --background-full: #fff;
  --background-pure: #fff;
  --background-error: #ffebe9;
  --transition-speed: 0.5s;
  --transition-ease: ease-in-out;
  --bold-color: #fc4c02;
  --danger-color: #cf222e;
  --danger-fill: #cf222e;
  --backdrop-color: rgb(0 0 0 / 25%);
  --shadow-color: rgb(0 0 0 / 10%);
  --link-color: blue;
  --control-border-radius: 7px;
  --surface-border-radius: 1rem;
  --tap-min: 24px;
  --font-family: -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif;
  font-family: var(--font-family);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;

  background-color: var(--background-full);
  color: var(--color-full);
}

@media (pointer: coarse) {
  :root {
    --tap-min: 32px;

    /* A quarter of the control's height, as 7 is of 28 */
    --control-border-radius: 8px;
  }
}

@media (prefers-color-scheme: dark) {
  :root {
    --color-full: #fff;
    --color-strong: #eee;
    --color-mid: #b7b7b7;
    --color-weak: #808080;
    --background-weak: #555;
    --background-mid: #444;
    --background-strong: #333;
    --background-full: #222;
    --background-pure: #000;
    --background-error: hsl(0 90% 30%);
    --bold-color: #fc4c02;
    --danger-color: #ffa198;
    --danger-fill: #b62324;
    /* Darker, as the page behind is dark already */
    --backdrop-color: rgb(0 0 0 / 50%);
    --shadow-color: rgb(0 0 0 / 60%);
    --link-color: lightblue;
    color-scheme: dark;
  }
}

#app {
  --inline-start-safe-area: env(safe-area-inset-left);
  --inline-end-safe-area: env(safe-area-inset-right);
  --top-safe-area: env(safe-area-inset-top);
  --bottom-safe-area: env(safe-area-inset-bottom);

  &:dir(rtl) {
    --inline-start-safe-area: env(safe-area-inset-right);
    --inline-end-safe-area: env(safe-area-inset-left);
  }
}
</style>
