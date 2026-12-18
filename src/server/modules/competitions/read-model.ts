// The public read model: published competitions for the public
// pages and the proxy's slug check. Anyone may read it; a draft is never
// in it. Loads under plain Node: relative imports only.

import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

import { authorize } from "../../access/can";
import type { AppDb } from "../../db/app-db";
import { competition, rubric, rubricCriterion } from "../../db/schema";
import { feeView, type FeeLine } from "./domain/fees";
import { COMPETITION_SLUG_PATTERN } from "./domain/slug";
import type { Discipline } from "./domain/vocabulary";
import type { CompetitionsContext } from "./manage";
import { toPublicCompetition, type PublicCompetition } from "./public-view";
import { withValues, type StoredCompetition } from "./store";
import {
  publicCompetitionTerms,
  type PublicCompetitionTerms,
} from "./terms/read";
import { storedFeesByCompetitionIds } from "./terms/repository";

/** One criterion of a published rubric, as visitors see it. */
export type PublicRubricCriterion = {
  label: string;
  description: string;
  weight: number;
  minScore: number;
  maxScore: number;
};

/** One discipline's published judging rubric, as visitors see it. */
export type PublicRubric = {
  discipline: Discipline;
  criteria: PublicRubricCriterion[];
};

/** One published competition in the public listing, with its stored fees. */
export type ListedCompetition = PublicCompetition & {
  fees: FeeLine[];
};

/** One published competition with its fees, prizes, documents and rubrics. */
export type PublishedCompetition = PublicCompetition & {
  terms: PublicCompetitionTerms;
  rubrics: PublicRubric[];
};

/**
 * Published (including judging-locked) rubrics for a competition's offered
 * disciplines, in discipline order, with ordered criteria and no staff fields.
 * Draft and superseded rubrics are never returned.
 */
export async function publicCompetitionRubrics(
  db: AppDb,
  comp: { id: string; disciplines: readonly Discipline[] }
): Promise<PublicRubric[]> {
  if (comp.disciplines.length === 0) return [];
  const rubrics = await db
    .select({
      id: rubric.id,
      discipline: rubric.discipline,
    })
    .from(rubric)
    .where(
      and(
        eq(rubric.competitionId, comp.id),
        eq(rubric.status, "published"),
        inArray(rubric.discipline, [...comp.disciplines])
      )
    );
  if (rubrics.length === 0) return [];

  const criteriaRows = await db
    .select({
      rubricId: rubricCriterion.rubricId,
      label: rubricCriterion.label,
      description: rubricCriterion.description,
      weight: rubricCriterion.weight,
      minScore: rubricCriterion.minScore,
      maxScore: rubricCriterion.maxScore,
    })
    .from(rubricCriterion)
    .where(
      inArray(
        rubricCriterion.rubricId,
        rubrics.map((row) => row.id)
      )
    )
    .orderBy(asc(rubricCriterion.rubricId), asc(rubricCriterion.position));

  const criteriaByRubric = new Map<string, PublicRubricCriterion[]>();
  for (const row of criteriaRows) {
    const list = criteriaByRubric.get(row.rubricId) ?? [];
    list.push({
      label: row.label,
      description: row.description,
      weight: row.weight,
      minScore: row.minScore,
      maxScore: row.maxScore,
    });
    criteriaByRubric.set(row.rubricId, list);
  }

  const rubricIdByDiscipline = new Map(
    rubrics.map((row) => [row.discipline, row.id])
  );
  return comp.disciplines.flatMap((discipline) => {
    const rubricId = rubricIdByDiscipline.get(discipline);
    if (!rubricId) return [];
    const criteria = criteriaByRubric.get(rubricId) ?? [];
    return criteria.length > 0 ? [{ discipline, criteria }] : [];
  });
}

const isPublished = isNotNull(competition.publishedAt);

function publicViews(
  stored: readonly StoredCompetition[]
): PublicCompetition[] {
  return stored.flatMap(({ row, values }) => {
    if (row.status === "draft" || row.publishedAt === null) return [];
    const view = toPublicCompetition(
      {
        id: row.id,
        slug: row.slug,
        status: row.status,
        publishedAt: row.publishedAt,
      },
      values
    );
    return view ? [view] : [];
  });
}

const opens = (view: PublicCompetition) =>
  view.keyDates
    .find((date) => date.kind === "registration_opens")
    ?.at.getTime() ?? Number.POSITIVE_INFINITY;

/** Every published competition, the one whose registration opens first first. */
export async function listPublishedCompetitions(
  ctx: CompetitionsContext
): Promise<ListedCompetition[]> {
  await authorize(ctx, "competition.read_published");
  const rows = await ctx.db.select().from(competition).where(isPublished);
  const views = publicViews(await withValues(ctx.db, rows)).sort(
    (a, b) => opens(a) - opens(b) || a.name.localeCompare(b.name, "en-IN")
  );
  const feesById = await storedFeesByCompetitionIds(
    ctx.db,
    views.map((view) => view.id)
  );
  return views.map((view) => ({
    ...view,
    fees: feeView(view.participation, feesById.get(view.id) ?? {}),
  }));
}

/** The published competition at /competitions/<slug>, or null. */
export async function getPublishedCompetition(
  ctx: CompetitionsContext,
  input: { slug: string }
): Promise<PublishedCompetition | null> {
  await authorize(ctx, "competition.read_published");
  if (!COMPETITION_SLUG_PATTERN.test(input.slug)) return null;
  const rows = await ctx.db
    .select()
    .from(competition)
    .where(and(eq(competition.slug, input.slug), isPublished));
  const [view] = publicViews(await withValues(ctx.db, rows));
  if (!view) return null;
  const [terms, rubrics] = await Promise.all([
    publicCompetitionTerms(ctx.db, view),
    publicCompetitionRubrics(ctx.db, view),
  ]);
  return { ...view, terms, rubrics };
}

/** The slugs of every published competition, in order. */
export async function publishedCompetitionSlugs(
  ctx: CompetitionsContext
): Promise<string[]> {
  await authorize(ctx, "competition.read_published");
  const rows = await ctx.db
    .select({ slug: competition.slug })
    .from(competition)
    .where(isPublished)
    .orderBy(asc(competition.slug));
  return rows.map((row) => row.slug);
}
