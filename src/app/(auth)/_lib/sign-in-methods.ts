// The ways in for the sign-in and sign-up pages' static
// shell (#324 round 3). The server reads them when it regenerates a page
// after the build, so opening the page then needs no database and doesn't
// wait for a sleeping one. Switching sign-in methods or signup mode refreshes
// the cached options.

import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import type { Actor } from "@/server/actor";
import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import { SIGN_IN_METHODS_TAG } from "@/server/identity/sign-in-methods-tag";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
  isNextBuild,
  PUBLIC_READER,
} from "@/server/modules/cms/cached";
import { cmsTag } from "@/server/modules/cms/domain/documents";

export async function readAuthPageOptions(
  actor: Actor,
  intent: "sign-in" | "sign-up"
) {
  const scope = as(actor);
  const [methods, signupMode] = await Promise.all([
    scope.signInMethods(),
    intent === "sign-up" ? scope.signUpMode() : null,
  ]);
  return { methods, signupMode };
}

/**
 * The ways in, or null in `next build` and when the read fails: the page
 * then reads them at request time. "max", as the donate page's terms: the
 * shell keeps them until a switch changes (the tag) or 30 days pass.
 */
export async function loadPublishedSignInMethods(
  intent: "sign-in" | "sign-up"
) {
  "use cache";
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  cacheTag(SIGN_IN_METHODS_TAG);
  if (intent === "sign-up") {
    cacheTag(cmsTag("legal_privacy"), cmsTag("legal_terms"));
  }
  try {
    const options = await readAuthPageOptions(PUBLIC_READER, intent);
    cacheLife("max");
    return options;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Sign-in pages: the static shell could not read the ways in: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return null;
  }
}
