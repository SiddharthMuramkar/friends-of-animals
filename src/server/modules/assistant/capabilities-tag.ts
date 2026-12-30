import { SIGNUP_MODE_KEY } from "../../identity/signup-mode";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "../consent/domain/child-route-settings";
import { CONTACT_FORM_ENABLED_KEY } from "../contact/domain/form-setting";

/** Cache tag for the help page's read of `siteCapabilities`. */
export const SITE_CAPABILITIES_TAG = "assistant:capabilities";

/** The settings `siteCapabilities` reads (./site-capabilities.ts). */
export const CAPABILITY_SETTINGS: readonly string[] = [
  SIGNUP_MODE_KEY,
  SCHOOL_CHILD_ROUTE,
  INDIVIDUAL_CHILD_ROUTE,
  CONTACT_FORM_ENABLED_KEY,
  "donations.enabled",
  "donations.recurringEnabled",
  "volunteers.applicationsOpen",
  "clubs.enabled",
  "auctions.enabled",
];

/** The cached reads to refresh when the setting `key` changes. */
export function capabilityTagsForSetting(key: string): string[] {
  return CAPABILITY_SETTINGS.includes(key) ? [SITE_CAPABILITIES_TAG] : [];
}
