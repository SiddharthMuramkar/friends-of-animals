// The help page's reads of `siteCapabilities`, cached under
// SITE_CAPABILITIES_TAG (a switch in /admin/settings) and the competitions'
// tag. "hours": registration also opens and closes by the clock. Two reads
// for the reason in contact/_lib/form-enabled.ts: the static shell's copy,
// and the one at request time while that shell has none. Both give null when
// they can't read, and the page then says a part may be closed.

import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import type { SiteCapabilities } from "@/content/help/types";
import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import { SITE_CAPABILITIES_TAG } from "@/server/modules/assistant/capabilities-tag";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
  isNextBuild,
  PUBLIC_READER,
} from "@/server/modules/cms/cached";
import { COMPETITION_TAGS } from "@/server/modules/competitions";

async function read(): Promise<SiteCapabilities | null> {
  cacheTag(SITE_CAPABILITIES_TAG, COMPETITION_TAGS.list);
  try {
    const capabilities = await as(PUBLIC_READER).siteCapabilities();
    cacheLife("hours");
    return capabilities;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Help page: could not read what is open: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return null;
  }
}

export async function loadCapabilities(): Promise<SiteCapabilities | null> {
  "use cache";
  return read();
}

export async function loadPublishedCapabilities(): Promise<SiteCapabilities | null> {
  "use cache";
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  return read();
}
