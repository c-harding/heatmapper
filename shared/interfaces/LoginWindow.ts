/** Why a login window did not log in, as it tells the window that opened it */
export type LoginFailure =
  | 'cancelled'
  | 'busy'
  | 'unreachable'
  | 'wrong-athlete'
  | 'signed-out'
  | 'failed';

/** Sent by a login window that failed to the window that opened it */
export interface LoginFailedMessage {
  type: 'heatmapper:login-failed';
  reason: LoginFailure;
}

/** The answer of a window that has shown the failure, which lets the login window close */
export const LOGIN_FAILURE_SHOWN = 'heatmapper:login-failure-shown';
