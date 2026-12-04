// The cache tag of the sign-in and sign-up pages' read of the ways in
// (signInMethods), which their static shell holds (#324 round 3). The
// settings Server Action calls `updateTag` with these after a change.

import { SIGNUP_MODE_KEY } from "./signup-mode";

export const SIGN_IN_METHODS_TAG = "identity:sign-in-methods";

/** The cached reads to refresh when the setting `key` changes. */
export function signInMethodsTagsForSetting(key: string): string[] {
  return key === "auth.emailSignIn" ||
    key === "auth.googleSignIn" ||
    key === SIGNUP_MODE_KEY ||
    key === "sms.enabled"
    ? [SIGN_IN_METHODS_TAG]
    : [];
}
