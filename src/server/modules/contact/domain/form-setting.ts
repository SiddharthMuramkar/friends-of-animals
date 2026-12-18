// Runtime setting and cache tag for the public /contact form.
//
// Loads under plain Node (settings catalogue, seed script, launch check):
// relative imports only, no "server-only".

import type { AppEnv } from "../../../../lib/site";

export const CONTACT_FORM_ENABLED_KEY = "contact.formEnabled" as const;

/** Cache tag for the /contact static shell's form-availability read. */
export const CONTACT_FORM_TAG = "contact:form-enabled";

/** Fail closed in production until staff enable it; keep open in local/CI. */
export function defaultContactFormEnabled(appEnv: AppEnv): boolean {
  return appEnv !== "production";
}

/** The cached reads to refresh when the setting `key` changes. */
export function contactFormTagsForSetting(key: string): string[] {
  return key === CONTACT_FORM_ENABLED_KEY ? [CONTACT_FORM_TAG] : [];
}
