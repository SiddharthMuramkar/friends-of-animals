// The contact page's reads of `contact.formEnabled`, cached under
// CONTACT_FORM_TAG: changing the setting in /admin/settings refreshes them.
// loadPublishedContactFormEnabled puts the switch's state in the page's static
// shell when the server regenerates the page after the build, so opening the
// page doesn't flash the closed notice or wait for a sleeping database. Until
// then, or when that read fails, the page reads loadContactFormEnabled at
// request time inside <Live>; a failed read fails closed (false), and is
// retried in 15 seconds.

import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
  isNextBuild,
  PUBLIC_READER,
} from "@/server/modules/cms/cached";
import { CONTACT_FORM_TAG } from "@/server/modules/contact/domain/form-setting";

export async function loadContactFormEnabled(): Promise<boolean> {
  "use cache";
  cacheTag(CONTACT_FORM_TAG);
  try {
    const enabled = await as(PUBLIC_READER).isContactFormEnabled();
    cacheLife("hours");
    return enabled;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Contact page: could not read contact.formEnabled: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return false;
  }
}

/**
 * Whether the public contact form is open for the static shell, or null in
 * `next build` and when the read fails (the page then reads it at request
 * time). "max": the shell keeps the value until `contact.formEnabled` changes
 * (the tag) or 30 days pass.
 */
export async function loadPublishedContactFormEnabled(): Promise<
  boolean | null
> {
  "use cache";
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  cacheTag(CONTACT_FORM_TAG);
  try {
    const enabled = await as(PUBLIC_READER).isContactFormEnabled();
    cacheLife("max");
    return enabled;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Contact page: the static shell could not read contact.formEnabled: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return null;
  }
}
