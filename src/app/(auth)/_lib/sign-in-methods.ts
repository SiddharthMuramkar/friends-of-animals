// The ways in (email, phone) for the sign-in and sign-up pages' static
// shell (#324 round 3). The server reads them when it regenerates a page
// after the build, so opening the page then needs no database and doesn't
// wait for a sleeping one. Cached under SIGN_IN_METHODS_TAG: switching
// email sign-in or SMS refreshes them.

import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import type { SignInMethods } from "@/server/identity";
import { SIGN_IN_METHODS_TAG } from "@/server/identity/sign-in-methods-tag";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
  isNextBuild,
  PUBLIC_READER,
} from "@/server/modules/cms/cached";

/**
 * The ways in, or null in `next build` and when the read fails: the page
 * then reads them at request time. "max", as the donate page's terms: the
 * shell keeps them until a switch changes (the tag) or 30 days pass.
 */
export async function loadPublishedSignInMethods(): Promise<SignInMethods | null> {
  "use cache";
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  cacheTag(SIGN_IN_METHODS_TAG);
  try {
    const methods = await as(PUBLIC_READER).signInMethods();
    cacheLife("max");
    return methods;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Sign-in pages: the static shell could not read the ways in: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return null;
  }
}
