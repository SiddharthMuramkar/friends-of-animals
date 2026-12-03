import { describe, expect, it } from "vitest";

import {
  SIGN_IN_METHODS_TAG,
  signInMethodsTagsForSetting,
} from "./sign-in-methods-tag";

// The sign-in and sign-up pages keep the ways in (email, phone) in their
// static shell (#324 round 3). Changing either switch must refresh it.

describe("signInMethodsTagsForSetting", () => {
  it("refreshes the pages' ways in when email sign-in is switched", () => {
    expect(signInMethodsTagsForSetting("auth.emailSignIn")).toEqual([
      SIGN_IN_METHODS_TAG,
    ]);
  });

  it("refreshes them when SMS is switched", () => {
    expect(signInMethodsTagsForSetting("sms.enabled")).toEqual([
      SIGN_IN_METHODS_TAG,
    ]);
  });

  it("leaves them for any other setting", () => {
    expect(signInMethodsTagsForSetting("donations.enabled")).toEqual([]);
  });
});
