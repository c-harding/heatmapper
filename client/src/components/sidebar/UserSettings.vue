<script setup lang="ts">
import { type Permissions, type UserInfo } from '@strava-heatmapper/shared/interfaces';
import { computed } from 'vue';

import { useUserStore } from '@/stores/UserStore';
import { countOtherSessions } from '@/utils/strings';

import ErrorTooltip from '../tooltip/ErrorTooltip.vue';
import { TooltipError } from '../tooltip/TooltipError';
import { useErrorTooltip } from '../tooltip/useErrorTooltip';
import UIButton from '../ui/UIButton.vue';
import UIExternalLink from '../ui/UIExternalLink.vue';
import UIIcon from '../ui/UIIcon.vue';

const { user } = defineProps<{
  user: UserInfo;
}>();

const emit = defineEmits<{
  logout: [];
}>();

const imgSrc = computed<string | undefined>(() => user.image62);
const imgSrcSet = computed<string | undefined>(() => {
  if (!user) return;
  return [
    { src: user.image62, width: 62 },
    { src: user.image124, width: 124 },
  ]
    .filter(({ src }) => src)
    .map(({ src, width }) => `${src} ${width}w`)
    .join(', ');
});

const fullName = computed<string | undefined>(
  () => user && [user.firstName, user.lastName].filter(Boolean).join(' '),
);

const profileLink = computed(() => user && `https://www.strava.com/athletes/${user.id}`);

const otherSessions = computed<number>(() => (user ? Math.max(user.sessionCount - 1, 0) : 0));
// The calendar counts as a session, but is not somewhere the user is signed in
const hasCalendar = computed(() => !!user?.calendarUrls);
const otherBrowsers = computed(() =>
  Math.max(otherSessions.value - (hasCalendar.value ? 1 : 0), 0),
);

const userStore = useUserStore();

const permissionLabels: { key: keyof Permissions; label: string }[] = [
  { key: 'activities', label: 'Activities' },
  { key: 'privateActivities', label: 'Private activities' },
  { key: 'privateRoutes', label: 'Private routes' },
];

const missingPermissions = computed(() =>
  permissionLabels.some(({ key }) => !user.permissions[key]),
);

const {
  targetRef: authoriseLink,
  errorMessage: authoriseError,
  dismissLast: dismissAuthoriseError,
  showError: showAuthoriseError,
} = useErrorTooltip();

/** Asks Strava again for what it has not allowed, keeping this session */
async function authorise() {
  dismissAuthoriseError();
  try {
    await userStore.authorise();
  } catch (error) {
    if (!(error instanceof TooltipError)) throw error;
    showAuthoriseError(error.message, error.timeout);
  }
}

const logout = async (global = false) => {
  const url = global ? '/api/user?global' : '/api/user';
  let error: unknown = undefined;
  try {
    const response = await fetch(url, { method: 'DELETE' });
    if (response.status >= 200 && response.status < 300) {
      emit('logout');
      return;
    } else error = response;
  } catch (e) {
    error = e;
  }
  throw new TooltipError('Cannot log out, please try again later', { cause: error });
};
</script>
<template>
  <h3>User Settings</h3>
  <div :class="$style.flexLine">
    <img :class="$style.profilePic" :srcset="imgSrcSet" :src="imgSrc" />
    <UIExternalLink :href="profileLink" :class="$style.userName">{{ fullName }}</UIExternalLink>
    <UIButton @click="logout(false)"> Sign out </UIButton>
  </div>
  <div :class="$style.flexLine">
    <div v-if="otherBrowsers && hasCalendar">
      You are signed in in {{ countOtherSessions(otherBrowsers) }} and a calendar.
    </div>
    <div v-else-if="otherBrowsers">
      You are signed in in {{ countOtherSessions(otherBrowsers) }}.
    </div>
    <div v-else-if="hasCalendar">Apart from a calendar, you are not signed in anywhere else.</div>
    <div v-else>You are not signed in anywhere else.</div>
    <UIButton danger :disabled="!otherSessions" @click="logout(true)">
      Sign out everywhere
    </UIButton>
  </div>
  <div :class="$style.permissionsHeading">
    <h4>Permissions</h4>
    <button
      v-if="missingPermissions"
      ref="authoriseLink"
      type="button"
      :class="$style.link"
      @click="authorise"
    >
      Authorise on Strava
      <ErrorTooltip :errorMessage="authoriseError" @dismiss="dismissAuthoriseError" />
    </button>
  </div>
  <ul :class="$style.pills">
    <li
      v-for="{ key, label } in permissionLabels"
      :key="key"
      :class="user.permissions[key] ? $style.allowed : $style.missing"
    >
      <UIIcon inline :icon="user.permissions[key] ? 'check' : 'close'" />
      {{ label }}
      <span :class="$style.visuallyHidden">
        {{ user.permissions[key] ? 'authorised' : 'not authorised' }}
      </span>
    </li>
  </ul>
</template>

<style module lang="scss">
.profilePic {
  width: 31px;
  border-radius: 50%;
}

.flexLine {
  margin-inline-end: -0.5rem;
  display: flex;
  align-items: center;
  gap: 0.5em;
  margin-block: 0.5em;

  > button {
    margin-inline-start: auto;
  }
}

// The heading, then the link that fixes what is missing
.permissionsHeading {
  margin-block: 1rem 0.5rem;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5em;

  > h4 {
    margin: 0;
  }
}

// A button that reads as a link, as in the calendar's options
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

// One line of pills, each with a tick or a cross, wrapping if the dialog is narrow
.pills {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em;

  > li {
    display: inline-flex;
    align-items: center;
    gap: 0.25em;
    padding: 0.15em 0.65em 0.15em 0.45em;
    border-radius: 999px;
    font-size: 0.875rem;
    font-weight: 600;
  }

  > .allowed {
    background: var(--background-success);
    color: var(--color-on-success);
  }

  > .missing {
    background: var(--background-error);
    color: var(--color-on-error);
  }
}

// Read out, but not shown: the pill's colour and icon say it
.visuallyHidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

// More specific than the app's own a[href], which would otherwise colour it as a plain link
a[href].userName {
  color: var(--bold-color);
  font-weight: 600;

  &:not(:hover) {
    text-decoration: none;
  }
}
</style>
