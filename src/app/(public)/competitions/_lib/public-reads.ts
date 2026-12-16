import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import {
  type CompetitionView,
  fromPublic,
} from "@/components/competitions/model";
import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
  isNextBuild,
} from "@/server/modules/cms/cached";
import { COMPETITION_TAGS } from "@/server/modules/competitions";
import { COMPETITION_SLUG_PATTERN } from "@/server/modules/competitions/domain/slug";

import { publicCacheLife } from "./cache-life";
import { PUBLIC_READER } from "./public-reader";

// The public pages' reads of published competitions. Each is cached and
// tagged, so the admin's publish and edit actions refresh the pages with
// updateTag, without a deploy. The worker's status moves can't call
// updateTag, so each read lives only until the next move among the
// competitions it holds (see cache-life.ts). Neither runs while the app is
// built: the list page reads after connection(), and the detail route
// lists only a placeholder, which never reaches the database.

/** Every published competition, soonest first, as the list shows them. */
export async function publishedCompetitions(): Promise<CompetitionView[]> {
  "use cache";
  cacheTag(COMPETITION_TAGS.list);
  const list = await as(PUBLIC_READER).listPublishedCompetitions();
  cacheLife(publicCacheLife(list, new Date()));
  return list.map(fromPublic);
}

/** The published competition with this slug, or null. */
export async function publishedCompetition(
  slug: string
): Promise<CompetitionView | null> {
  "use cache";
  // The build's placeholder, or anything else that can't be a slug.
  if (!COMPETITION_SLUG_PATTERN.test(slug)) return null;
  cacheTag(COMPETITION_TAGS.list, COMPETITION_TAGS.slug(slug));
  const competition = await as(PUBLIC_READER).getPublishedCompetition({
    slug,
  });
  cacheLife(publicCacheLife(competition ? [competition] : [], new Date()));
  return competition ? fromPublic(competition) : null;
}

/**
 * Published competitions for the home page's cached static shell. Returns
 * null during `next build` (no database) so the shell keeps its fallback and
 * regenerates on the first live request.
 */
export async function publishedHomeCompetitions(): Promise<
  readonly CompetitionView[] | null
> {
  "use cache";
  cacheTag(COMPETITION_TAGS.list);
  if (isNextBuild()) {
    cacheLife(BUILD_SHELL_LIFE);
    return null;
  }
  try {
    const list = await as(PUBLIC_READER).listPublishedCompetitions();
    cacheLife(publicCacheLife(list, new Date()));
    return list.map(fromPublic);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Competitions: could not read the home listing: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return [];
  }
}

/** Live fallback for Draft Mode and streaming home requests. */
export async function liveHomeCompetitions(): Promise<
  readonly CompetitionView[]
> {
  try {
    const list = await as(PUBLIC_READER).listPublishedCompetitions();
    return list.map(fromPublic);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Competitions: could not read the live home listing: ${errorSummaryForLogs(error)}`
    );
    return [];
  }
}
