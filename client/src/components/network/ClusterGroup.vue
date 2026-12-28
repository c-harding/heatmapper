<script setup lang="ts">
import { MAX_NAME_LENGTH, MAX_NAMES_PER_PROFILE } from '@strava-heatmapper/shared/interfaces';
import { nextTick, ref } from 'vue';

import { type NetworkCluster, useNetworkStore } from '@/stores/NetworkStore';

import SidebarGroup from '../sidebar/SidebarGroup.vue';
import ErrorTooltip from '../tooltip/ErrorTooltip.vue';
import { useErrorTooltip } from '../tooltip/useErrorTooltip';
import UIButton from '../ui/UIButton.vue';
import UIIcon from '../ui/UIIcon.vue';

const { cluster } = defineProps<{ cluster: NetworkCluster }>();

const emit = defineEmits<{
  zoomToSelected: [];
}>();

const networkStore = useNetworkStore();

const editing = ref(false);
const draft = ref('');
const input = ref<HTMLInputElement>();
const renameButton = ref<HTMLButtonElement>();
const acceptButton = ref<HTMLButtonElement>();

const {
  targetRef: warningTarget,
  errorMessage: warning,
  dismissLast,
  showError,
} = useErrorTooltip();

function warn(target: HTMLElement | undefined, message: string) {
  warningTarget.value = target;
  showError(message);
}

/** Whether the cluster may take a name, warning at `target` if not */
function canName(target: HTMLElement | undefined) {
  if (cluster.name || networkStore.canName) return true;
  warn(
    target,
    `Up to ${MAX_NAMES_PER_PROFILE.toLocaleString('en-GB')} clusters can be named in a profile: clear a name to make room`,
  );
  return false;
}

async function startEditing() {
  if (!canName(renameButton.value)) return;
  draft.value = cluster.name?.name ?? cluster.suggestion?.name ?? '';
  editing.value = true;
  await nextTick();
  input.value?.select();
}

function checkLength() {
  if (draft.value.length >= MAX_NAME_LENGTH) {
    warn(input.value, `Names can be up to ${MAX_NAME_LENGTH} characters`);
  }
}

function acceptSuggestion() {
  if (canName(acceptButton.value)) networkStore.acceptSuggestion(cluster);
}

/** Puts a suggested town in the field, keeping the field focused. */
function fill(name: string) {
  draft.value = name;
  input.value?.focus();
}

function finishEditing(save: boolean) {
  // Enter both submits and, by taking the field away, blurs it
  if (!editing.value) return;
  editing.value = false;
  if (!save) return;
  // A suggested town is kept at the centre it is at
  const chosen = cluster.suggestions.find(({ name }) => name === draft.value.trim());
  void networkStore.rename(cluster, draft.value, chosen?.at);
}
</script>

<template>
  <SidebarGroup :group="cluster" @zoom-to-selected="emit('zoomToSelected')">
    <template #name>
      <form v-if="editing" :class="$style.form" @submit.prevent="finishEditing(true)">
        <input
          ref="input"
          v-model="draft"
          :class="$style.input"
          aria-label="Cluster name"
          placeholder="Unnamed"
          :maxlength="MAX_NAME_LENGTH"
          @input="checkLength"
          @click.stop
          @dblclick.stop
          @blur="finishEditing(true)"
          @keydown.esc.stop.prevent="finishEditing(false)"
        />
      </form>
      <span v-else-if="cluster.suggestion" :class="[$style.name, $style.unnamed]">
        {{ cluster.suggestion.name }}
      </span>
      <span v-else :class="[$style.name, !cluster.name && !cluster.disconnected && $style.unnamed]">
        {{ cluster.date }}
        <template v-if="cluster.countries.length">
          · <span :class="$style.countries">{{ cluster.countries.join('/') }}</span>
        </template>
      </span>
    </template>
    <template v-if="cluster.suggestion && !editing" #afterName>
      <button
        ref="acceptButton"
        type="button"
        :class="[$style.rename, $style.accept]"
        :aria-label="`Name it ${cluster.suggestion.name}`"
        title="Accept suggested name"
        @click.stop="acceptSuggestion"
        @dblclick.stop
      >
        <UIIcon icon="check" inline />
      </button>
    </template>
    <template v-if="!cluster.disconnected && !editing" #actions>
      <button
        ref="renameButton"
        type="button"
        :class="$style.rename"
        :aria-label="cluster.name ? `Rename ${cluster.name.name}` : 'Name this cluster'"
        @click.stop="startEditing"
        @dblclick.stop
      >
        <UIIcon icon="edit" inline />
      </button>
    </template>
    <template v-if="editing && cluster.suggestions.length" #below>
      <div :class="$style.places">
        <span :class="$style.placesHeading">Suggested names</span>
        <div :class="$style.placeButtons">
          <!-- Pressing one leaves the field focused, so that it is not saved before it is filled -->
          <UIButton
            v-for="suggestion of cluster.suggestions"
            :key="suggestion.name"
            type="button"
            :icon="suggestion.name === draft.trim() ? 'check' : undefined"
            :aria-pressed="suggestion.name === draft.trim()"
            @mousedown.prevent
            @click="fill(suggestion.name)"
          >
            {{ suggestion.name }}
            <span :class="$style.placeCount">{{
              suggestion.activities.toLocaleString('en-GB')
            }}</span>
          </UIButton>
        </div>
      </div>
    </template>
    <template v-if="cluster.alsoNamed.length" #details>
      <div :class="$style.aliases">
        <span :class="$style.aliasesHeading">Also named</span>
        <span v-for="alias of cluster.alsoNamed" :key="alias.key" :class="$style.alias">
          <button
            type="button"
            :class="$style.aliasName"
            :title="`Call this cluster ${alias.name}`"
            @click="networkStore.preferAlias(cluster, alias)"
          >
            {{ alias.name }}
          </button>
          <button
            type="button"
            :class="$style.aliasRemove"
            :aria-label="`Forget the name ${alias.name}`"
            @click="networkStore.forgetAlias(alias)"
          >
            <UIIcon icon="close" inline />
          </button>
        </span>
      </div>
    </template>
  </SidebarGroup>
  <ErrorTooltip :errorMessage="warning" @dismiss="dismissLast" />
</template>

<style module lang="scss">
// One line, as the header has room for no more
.name {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.unnamed {
  font-style: italic;
  color: var(--color-mid);
}

// ISO codes, which would stand out in full capitals
.countries {
  font-variant-caps: all-small-caps;
}

// Within the name's line, as the row has no room above it
.accept[class] {
  flex: none;
  padding-block: 0;
  margin-inline: 0.125em 0;
}

.form {
  display: flex;
}

.input {
  flex: 1;
  min-width: 0;
  font: inherit;
  // The height of the name it stands in for, so the stats below stay put
  box-sizing: border-box;
  height: 1lh;
  margin: 0;
  padding: 0 0.25em;
  border: 1px solid var(--color-weak);
  border-radius: var(--control-border-radius);
  background: var(--background-full);
  color: inherit;
}

.rename {
  all: unset;
  cursor: pointer;
  display: grid;
  place-items: center;
  padding: 0.375em;
  margin-inline-end: 0.5em;
  border-radius: var(--control-border-radius);
  color: var(--color-mid);

  &:hover {
    background: var(--background-mid);
  }

  &:focus-visible {
    outline: revert;
  }
}

.aliases {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375em;
  padding: 0.5em 1em;
  background: var(--background-strong);
}

.aliasesHeading {
  font-size: 0.75em;
  font-weight: 600;
  color: var(--color-mid);
}

.alias {
  display: flex;
  font-size: 0.875em;
  height: var(--tap-min);
  border: 1px solid var(--background-weak);
  border-radius: calc(var(--tap-min) / 2);
  background: var(--background-full);
  overflow: hidden;

  > button {
    all: unset;
    cursor: pointer;

    &:hover {
      background: var(--background-mid);
    }

    &:focus-visible {
      outline: revert;
      outline-offset: -2px;
    }
  }

  // Between the name and the cross, shared by the two buttons
  --gap: calc(var(--tap-min) / 2 - 0.5em);

  // Inside the rule above, which would otherwise unset their padding
  > .aliasName {
    padding-inline: 0.5em calc(var(--gap) / 2);
  }

  // The cross at the centre of the pill's rounded end
  > .aliasRemove {
    display: grid;
    place-items: center;
    padding-inline: calc(var(--gap) / 2) var(--gap);
    color: var(--color-mid);
  }
}
.places {
  display: flex;
  flex-direction: column;
  padding: 0.25em 0.5rem;
}

// As the sidebar's other labels
.placesHeading {
  font-size: 0.75em;
  font-weight: 600;
  color: var(--color-mid);
  padding-inline: 0.5rem;
}

.placeButtons {
  display: flex;
  flex-wrap: wrap;

  > * {
    margin: 0.25rem;
  }
}

.placeCount {
  color: var(--color-mid);
}
</style>
