import type {
  CompetitionCardModel,
  CompetitionStatus,
} from "@/components/competitions/model";
import type { HomeBody, HomeSectionKey } from "@/server/modules/cms/kinds/home";

/**
 * The home page's layout is the `home` CMS document: the hero's text and
 * buttons, its four counters and which sections show, in order.
 */
export type HomeLayout = HomeBody;
export type { HomeSectionKey };

export function visibleSections(layout: HomeLayout): HomeSectionKey[] {
  return layout.sections.filter((s) => s.visible).map((s) => s.key);
}

/** Statuses the home page promotes; drafts, cancelled and finished ones stay off. */
const HOME_STATUSES: ReadonlySet<CompetitionStatus> = new Set([
  "PUBLISHED",
  "REGISTRATION_OPEN",
  "REGISTRATION_CLOSED",
  "IN_PROGRESS",
  "SCHOOL_JUDGING",
  "FOA_JUDGING",
]);

export const HOME_COMPETITIONS_LIMIT = 3;

type HomeCompetitionItem = Pick<
  CompetitionCardModel,
  "name" | "slug" | "status" | "keyDates"
>;

function registrationClosesAt(c: HomeCompetitionItem): string | null {
  return c.keyDates.find((d) => d.kind === "registrationCloses")?.at ?? null;
}

function sortTime(c: HomeCompetitionItem): number {
  const closes = registrationClosesAt(c);
  if (closes) {
    const ms = Date.parse(closes);
    if (Number.isFinite(ms)) return ms;
  }
  const opens = c.keyDates.find((d) => d.kind === "registrationOpens")?.at;
  if (opens) {
    const ms = Date.parse(opens);
    if (Number.isFinite(ms)) return ms;
  }
  return Number.POSITIVE_INFINITY;
}

/** Live and upcoming published competitions: open registrations first, soonest closing first. */
export function homeCompetitions<T extends HomeCompetitionItem>(
  list: readonly T[],
  limit = HOME_COMPETITIONS_LIMIT
): T[] {
  return list
    .filter((c) => HOME_STATUSES.has(c.status))
    .toSorted((a, b) => {
      const openA = a.status === "REGISTRATION_OPEN" ? 0 : 1;
      const openB = b.status === "REGISTRATION_OPEN" ? 0 : 1;
      return (
        openA - openB ||
        sortTime(a) - sortTime(b) ||
        a.name.localeCompare(b.name, "en-IN")
      );
    })
    .slice(0, limit);
}

export type Announcement = { name: string; slug: string; expiresAt: string };

/** The open competition that closes soonest (still open at `now`, if given), as an announcement bar. */
export function openAnnouncement(
  list: readonly HomeCompetitionItem[],
  now?: number
): Announcement | null {
  const candidates = list.flatMap((c) => {
    if (c.status !== "REGISTRATION_OPEN") return [];
    const expiresAt = registrationClosesAt(c);
    if (!expiresAt) return [];
    const ms = Date.parse(expiresAt);
    if (!Number.isFinite(ms)) return [];
    if (now !== undefined && ms <= now) return [];
    return [{ name: c.name, slug: c.slug, expiresAt, ms }];
  });
  candidates.sort(
    (a, b) => a.ms - b.ms || a.name.localeCompare(b.name, "en-IN")
  );
  const first = candidates[0];
  return first
    ? { name: first.name, slug: first.slug, expiresAt: first.expiresAt }
    : null;
}

/** Hidden from `expiresAt` on. */
export function activeAnnouncement(
  a: Announcement | null,
  now: number
): Announcement | null {
  return a && now < Date.parse(a.expiresAt) ? a : null;
}
