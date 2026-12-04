import { describe, expect, it } from "vitest";

import {
  SIGN_IN_METHODS_TAG,
  signInMethodsTagsForSetting,
} from "./sign-in-methods-tag";

// Changing a sign-in method must refresh the auth pages' static shell.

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

  it("refreshes them when Google sign-in is switched", () => {
    expect(signInMethodsTagsForSetting("auth.googleSignIn")).toEqual([
      SIGN_IN_METHODS_TAG,
    ]);
  });

  it("refreshes the signup page when account creation mode changes", () => {
    expect(signInMethodsTagsForSetting("auth.signupMode")).toEqual([
      SIGN_IN_METHODS_TAG,
    ]);
  });

  it("leaves them for any other setting", () => {
    expect(signInMethodsTagsForSetting("donations.enabled")).toEqual([]);
  });
});
