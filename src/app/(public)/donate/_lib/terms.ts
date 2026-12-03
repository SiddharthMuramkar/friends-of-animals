// The donate page's reads of the donation terms (#106), cached under
// DONATION_TERMS_TAG: changing a donations.* setting refreshes them.
// loadPublishedDonationTerms puts the terms, and so the form, in the
// page's static shell, which the server makes when it regenerates the page
// after the build: opening the page then needs no database, so it doesn't
// wait for a sleeping one (#324 round 3). Until then, or when that read
// fails, the page reads loadDonationTerms at request time, inside <Live>,
// so the build needs no database; a failed read says giving is closed,
// and is retried in 15 seconds.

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
import {
  CLOSED_TERMS,
  DONATION_TERMS_TAG,
  type DonationTerms,
} from "@/server/modules/donations/terms";

export async function loadDonationTerms(): Promise<DonationTerms> {
  "use cache";
  cacheTag(DONATION_TERMS_TAG);
  try {
    const terms = await as(PUBLIC_READER).getDonationTerms();
    cacheLife("hours");
    return terms;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Donate page: could not read the terms: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return CLOSED_TERMS;
  }
}

/**
 * The terms for the static shell, or null in `next build` and when the
 * read fails (the page then reads them at request time). "max": the shell
 * keeps them until a donations setting changes (the tag) or 30 days pass,
 * so a link prefetch of a stale shell can't regenerate it, and read the
 * database, every hour.
 */
export async function loadPublishedDonationTerms(): Promise<DonationTerms | null> {
  "use cache";
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  cacheTag(DONATION_TERMS_TAG);
  try {
    const terms = await as(PUBLIC_READER).getDonationTerms();
    cacheLife("max");
    return terms;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Donate page: the static shell could not read the terms: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return null;
  }
}
