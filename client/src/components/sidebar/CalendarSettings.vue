<script lang="ts" setup>
import {
  type CalendarRange,
  calendarRanges,
  type UserInfo,
} from '@strava-heatmapper/shared/interfaces';
import { computed, ref } from 'vue';

import { useCalendarStore } from '@/stores/CalendarStore';
import { useUserStore } from '@/stores/UserStore';
import { timeAgo } from '@/utils/relativeTime';
import { useResettingRef } from '@/utils/resetting-ref';

import ErrorTooltip from '../tooltip/ErrorTooltip.vue';
import { TooltipError } from '../tooltip/TooltipError';
import { useErrorTooltip } from '../tooltip/useErrorTooltip';
import UIButton from '../ui/UIButton.vue';
import UIDropdown, { type DropdownOption } from '../ui/UIDropdown.vue';
import UILabelledIcon from '../ui/UILabelledIcon.vue';
import UIModal from '../ui/UIModal.vue';
import UIMultiText from '../ui/UIMultiText.vue';
import UITextField from '../ui/UITextField.vue';

const { user } = defineProps<{
  user: UserInfo;
}>();

const problem = computed(() => user.calendarStatus?.problem);
/** Whether private activities are in the feed: wanted, and allowed by Strava */
const includesPrivate = computed(
  () => !!user.calendarStatus?.privateAllowed && !!user.calendarStatus.includePrivate,
);
const lastChecked = computed(() => user.calendarStatus?.lastChecked);

/** Hands the address to the system's calendar app */
function subscribe(url: string) {
  window.location.href = url;
}

const copied = useResettingRef(false, 2000);

const calendarStore = useCalendarStore();

// A plain button, as UIButton trims its contents to a line of text, which cuts the picture
const {
  targetRef: connectButton,
  errorMessage: connectError,
  dismissLast: dismissConnectError,
  showError: showConnectError,
} = useErrorTooltip();

// Async only after opening the window, which must happen in the click
async function connect() {
  try {
    await calendarStore.connect();
  } catch (error) {
    if (!(error instanceof TooltipError)) throw error;
    showConnectError(error.message, error.timeout);
  }
}

const userStore = useUserStore();

const {
  targetRef: privateCheckbox,
  errorMessage: privateError,
  dismissLast: dismissPrivateError,
  showError: showPrivateError,
} = useErrorTooltip();

/** Saves the choice of private activities, once Strava allows them */
async function togglePrivate(event: Event) {
  const checkbox = event.target as HTMLInputElement;
  try {
    await calendarStore.setOptions({ includePrivate: checkbox.checked });
  } catch (error) {
    if (!(error instanceof TooltipError)) throw error;
    showPrivateError(error.message, error.timeout);
  } finally {
    // Shows what was saved, whatever the change asked for
    checkbox.checked = includesPrivate.value;
  }
}

const {
  targetRef: allowPrivateLink,
  errorMessage: allowPrivateError,
  dismissLast: dismissAllowPrivateError,
  showError: showAllowPrivateError,
} = useErrorTooltip();

/**
 * Logs the calendar in again, at the same address, so that Strava can allow private activities,
 * and then includes them. Async only after opening that window, which must happen in the click.
 */
async function allowPrivate() {
  try {
    if (!(await calendarStore.connect({ again: true }))) return;
    // Read from the store, as the prop may not have caught up yet
    if (!userStore.user?.calendarStatus?.privateAllowed) {
      throw new TooltipError('Strava did not allow private activities', { timeout: 0 });
    }
    await calendarStore.setOptions({ includePrivate: true });
  } catch (error) {
    if (!(error instanceof TooltipError)) throw error;
    showAllowPrivateError(error.message, error.timeout);
  }
}

const {
  targetRef: rangeControl,
  errorMessage: rangeError,
  dismissLast: dismissRangeError,
  showError: showRangeError,
} = useErrorTooltip();

/** The range being saved, shown until it is */
const savingRange = ref<CalendarRange>();

const rangeOptions: (DropdownOption & { value: CalendarRange })[] = [
  { value: '3-months', label: 'Last 3 months' },
  { value: '12-months', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
];

const range = computed<string | undefined>({
  get: () => savingRange.value ?? user.calendarStatus?.range ?? '12-months',
  set: (value) => {
    const chosen = calendarRanges.find((option) => option === value);
    if (chosen) void saveRange(chosen);
  },
});

async function saveRange(value: CalendarRange) {
  savingRange.value = value;
  try {
    await calendarStore.setOptions({ range: value });
  } catch (error) {
    if (!(error instanceof TooltipError)) throw error;
    showRangeError(error.message, error.timeout);
  } finally {
    savingRange.value = undefined;
  }
}

const confirmingDelete = ref(false);

function confirmDelete(open: boolean) {
  confirmingDelete.value = open;
}

async function deleteCalendar() {
  await calendarStore.deleteCalendar();
  confirmingDelete.value = false;
}

async function copy(url: string) {
  try {
    await navigator.clipboard.writeText(url);
  } catch (cause) {
    throw new TooltipError('Cannot copy, please select the address and copy it', { cause });
  }
  copied.value = true;
}
</script>
<template>
  <h3>Calendar</h3>
  <!-- A problem and its fix, set apart as an error -->
  <div :class="$style.rows">
    <div :class="[$style.intro, problem && $style.problem]">
      <p v-if="problem === 'stopped'">
        This calendar link has stopped updating, as Strava no longer accepts its login.
      </p>
      <p v-else-if="problem === 'not-allowed'">
        This calendar link is not updating, as it is not authorised to view your activities.
      </p>
      <p v-else-if="user.calendarUrls">
        Your activities are available as a calendar. Calendar apps check for new ones anywhere from
        every few hours to once a day.
        <template v-if="lastChecked">Last loaded {{ timeAgo(lastChecked) }}.</template>
        <template v-else>No calendar app has loaded it yet.</template>
      </p>
      <p v-else>
        See your activities in Apple Calendar, Google Calendar or Outlook, kept up to date. The link
        is private: anyone who has it can see your activities.
      </p>
      <div v-if="!user.calendarUrls || problem" :class="$style.connectLine">
        <div>{{ user.calendarUrls ? 'Reauthorise:' : 'Create calendar link:' }}</div>
        <button ref="connectButton" type="button" :class="$style.connect" @click="connect">
          <img src="@/assets/connect-to-strava.svg" alt="Connect with Strava" />
          <ErrorTooltip :errorMessage="connectError" @dismiss="dismissConnectError" />
        </button>
      </div>
    </div>
    <template v-if="user.calendarUrls">
      <div :class="$style.action">
        <UIButton icon="calendar_today" @click="subscribe(user.calendarUrls.webcal)">
          Subscribe in a calendar app
        </UIButton>
      </div>
      <div :class="$style.flexLine">
        <label :class="$style.address">
          <span>Or add it by address:</span>
          <UITextField
            :modelValue="user.calendarUrls.https"
            readonly
            @focusin="(event: FocusEvent) => (event.target as HTMLInputElement).select()"
          />
        </label>
        <UIButton :loadingDelay="100" @click="copy(user.calendarUrls.https)">
          <UIMultiText :selected="copied ? 'copied' : 'copy'" aria-live="polite">
            <template #copy>
              <UILabelledIcon icon="content_copy">Copy</UILabelledIcon>
            </template>
            <template #copied>
              <UILabelledIcon icon="check">Copied</UILabelledIcon>
            </template>
          </UIMultiText>
        </UIButton>
      </div>
      <div v-if="!problem">
        <label ref="rangeControl" :class="$style.rangeRow">
          <span>Activities from:</span>
          <UIDropdown v-model="range" :options="rangeOptions" />
          <ErrorTooltip :errorMessage="rangeError" @dismiss="dismissRangeError" />
        </label>
        <div :class="$style.hint">
          Older activities disappear from the calendar after the time limit.
        </div>
      </div>
      <div v-if="!problem" :class="$style.checkOption">
        <label :class="!user.calendarStatus?.privateAllowed && $style.disabled">
          <input
            ref="privateCheckbox"
            type="checkbox"
            :checked="includesPrivate"
            :disabled="!user.calendarStatus?.privateAllowed"
            @change="togglePrivate"
          />
          <span>Include private activities</span>
          <ErrorTooltip :errorMessage="privateError" @dismiss="dismissPrivateError" />
        </label>
        <div v-if="user.calendarStatus?.privateAllowed" :class="$style.hint">
          Anyone with the link can see them.
        </div>
        <div v-else :class="$style.hint">
          The calendar isn't authorised to view your private activities.
          <button ref="allowPrivateLink" type="button" :class="$style.link" @click="allowPrivate">
            Authorise on Strava
            <ErrorTooltip :errorMessage="allowPrivateError" @dismiss="dismissAllowPrivateError" />
          </button>
        </div>
      </div>
      <div :class="$style.deleteLine">
        <div>Deleting the link stops every calendar subscribed to it.</div>
        <UIButton danger @click="confirmDelete(true)">Delete link</UIButton>
      </div>
    </template>
  </div>
  <UIModal v-model="confirmingDelete" heading="Delete this calendar link?">
    <p>
      Calendars subscribed to it will stop updating. You can create a new link at any time, at a new
      address.
    </p>
    <div :class="$style.confirmButtons">
      <UIButton @click="confirmDelete(false)">Cancel</UIButton>
      <UIButton danger @click="deleteCalendar">Delete link</UIButton>
    </div>
  </UIModal>
</template>

<style module lang="scss">
// The picture as Strava gives it, as in the login prompt
.connect {
  all: unset;
  display: block;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid AccentColor;
    outline-offset: 2px;
  }
}

// Rows a rem apart. Those with controls take back the controls' own margin, so that the gaps are
// between what can be seen.
.rows {
  margin-block: 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.intro > p {
  margin: 0;
}

// As the error tooltips: the message, then the button that fixes it
.problem {
  padding: 0.75rem;
  border-radius: var(--control-border-radius);
  background: var(--background-error);

  > .connectLine {
    margin-block-start: 0.5rem;
  }
}

// The sentence, then the picture at the end, which has no margin to take back
.connectLine {
  margin-block-start: 1rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5em;
}

// As the user settings' rows: the sentence, then its button at the end
.deleteLine {
  margin-block: -0.5rem;
  margin-inline-end: -0.5rem;
  display: flex;
  align-items: center;
  gap: 0.5em;

  > button {
    margin-inline-start: auto;
  }
}

// The checkbox in its own column, so the hint lines up with the label's text
.checkOption {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  column-gap: 0.5em;

  > label {
    display: contents;

    &.disabled {
      color: var(--color-weak);
    }
  }

  > label > input {
    margin: 0;
  }

  > .hint {
    grid-column: 2;
  }
}

// The label, then the choices, which bring their own margin
.rangeRow {
  margin-block: -0.5rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-inline-end: -0.5rem;
  column-gap: 0;
}

// A button that reads as a link, in the middle of a sentence
.link {
  all: unset;
  color: var(--link-color);
  text-decoration: underline;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid AccentColor;
    outline-offset: 2px;
  }
}

.hint {
  margin-block-start: 0.25rem;
  font-size: 0.875rem;
}

.confirmButtons {
  display: flex;
  justify-content: flex-end;
  margin-inline-end: -0.5rem;
}

.action {
  margin: -0.5rem;
}

// Takes back the controls' own margin, so they line up with the text on both sides
// Its label at the top, so only the controls' margin below is taken back
.flexLine {
  margin: 0 -0.5rem -0.5rem;
  display: flex;
  flex-wrap: wrap;
  align-items: end;
}

.address {
  flex: 1 1 12em;
  min-width: 0;
  display: flex;
  flex-direction: column;

  > span {
    margin-inline-start: 0.5rem;
    font-size: 0.875rem;
  }
}
</style>
