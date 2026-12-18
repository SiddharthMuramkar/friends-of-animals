import { describe, expect, it } from "vitest";

import {
  CONTACT_FORM_ENABLED_KEY,
  CONTACT_FORM_TAG,
  contactFormTagsForSetting,
  defaultContactFormEnabled,
} from "./form-setting";

describe("contact form setting rules", () => {
  it("defaults closed in production and open in local and CI", () => {
    expect(defaultContactFormEnabled("production")).toBe(false);
    expect(defaultContactFormEnabled("local")).toBe(true);
    expect(defaultContactFormEnabled("ci")).toBe(true);
  });

  it("refreshes the contact form cache tag only when contact.formEnabled changes", () => {
    expect(contactFormTagsForSetting(CONTACT_FORM_ENABLED_KEY)).toEqual([
      CONTACT_FORM_TAG,
    ]);
    expect(contactFormTagsForSetting("donations.enabled")).toEqual([]);
  });
});
