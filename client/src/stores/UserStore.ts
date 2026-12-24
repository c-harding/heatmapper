import { type LoginFailure, type UserInfo } from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { type DeepReadonly, type Ref, ref, toRef } from 'vue';

import { TooltipError } from '@/components/tooltip/TooltipError';

import {
  type ContinueLogin,
  cookieToken,
  openReportingLoginWindow,
  useContinueLoginStore,
} from './ContinueLoginStore';

/** What to tell of each way asking Strava again for permissions can fail, unless it needs no telling */
const authoriseFailures: Record<LoginFailure, string | undefined> = {
  cancelled: undefined,
  busy: 'Strava is busy, please try again in a few minutes',
  unreachable: 'Cannot reach Strava, please try again later',
  'wrong-athlete': 'Cannot authorise, please try again',
  'signed-out': 'You are no longer signed in, please sign in again',
  failed: 'Cannot authorise, please try again',
};

export interface UseUser {
  user: Ref<UserInfo | undefined>;
  continueLogin: DeepReadonly<Ref<ContinueLogin | undefined>>;
  getUser(): Promise<void>;
  authorise(): Promise<void>;
}

export const useUserStore = defineStore('user', (): UseUser => {
  const continueLoginStore = useContinueLoginStore();

  const user = ref<UserInfo>();

  async function getUser(token?: string) {
    const userResponse = await fetch('/api/user', {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

    if (userResponse.status === 200) {
      user.value = await userResponse.json();
      // The login may have been completed somewhere the prompt cannot hear about
      const loggedInToken = token ?? cookieToken();
      if (loggedInToken) continueLoginStore.loggedIn(loggedInToken, 'user');
    } else if (!token && userResponse.status === 403) {
      const data = (await userResponse.json()) as { token: string };
      const token = await continueLoginStore.waitForLogin(
        data.token,
        userResponse.headers.get('Location')!,
        'user',
      );
      await getUser(token);
    } else {
      console.error(
        'encountered error',
        userResponse.status,
        userResponse.statusText,
        await userResponse.text(),
      );
      throw new Error('Cannot load user information');
    }
  }

  /**
   * Opens a login window that asks Strava again for this browser's permissions, keeping the
   * session, and shows what Strava allowed once it reports back. Must be called in a click, for the
   * browser to allow the window. Rejects if the window reports a failure worth telling.
   */
  async function authorise(): Promise<void> {
    const failure = await openReportingLoginWindow('/api/user/connect');
    if (!failure) return await getUser();
    // Without a session, asking for the user brings up the login prompt
    if (failure === 'signed-out') void getUser();
    const message = authoriseFailures[failure];
    if (message) throw new TooltipError(message, { timeout: 0 });
  }

  return {
    user,
    continueLogin: toRef(continueLoginStore, 'continueLogin'),
    getUser,
    authorise,
  };
});
