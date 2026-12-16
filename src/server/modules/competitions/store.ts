// Reading and writing a whole competition: its row, age groups, categories
// and key dates. The use cases and the seed write through here, so a
// competition is stored one way. Loads under plain Node (the seed script):
// relative imports only, no "server-only".

import { and, asc, eq, inArray } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import {
  competition,
  competitionAgeGroup,
  competitionCategory,
  competitionKeyDate,
  entry,
  registration,
  schoolRoundPick,
  type Competition,
  type CompetitionAgeGroup,
} from "../../db/schema";
import { uuidv7 } from "../../ids";
import type { AgeGroupInput } from "./domain/age-groups";
import {
  orderedKeyDates,
  type KeyDateKind,
  type KeyDates,
} from "./domain/key-dates";
import {
  DISCIPLINES,
  type Discipline,
  type PhysicalArtwork,
} from "./domain/vocabulary";
import type { CompetitionValues } from "./fields";

/** One stored category row, with its database id for in-place reconciliation. */
export type StoredCompetitionCategory = {
  id: string;
  discipline: Discipline;
  ageGroupId: string;
};

/** A stored competition: its row, values, and age-group / category rows. */
export type StoredCompetition = {
  row: Competition;
  values: CompetitionValues;
  ageGroups: CompetitionAgeGroup[];
  categories: StoredCompetitionCategory[];
};

function physicalArtworkOf(row: Competition): PhysicalArtwork {
  if (row.physicalArtwork === "top_n") {
    return { kind: "top_n", count: row.physicalArtworkTopN ?? 0 };
  }
  return { kind: row.physicalArtwork };
}

/**
 * The competition with this id, or null. `lock` holds its row until the
 * transaction ends, so two changes to one competition queue.
 */
export async function loadCompetition(
  db: AppDb,
  id: string,
  { lock = false }: { lock?: boolean } = {}
): Promise<StoredCompetition | null> {
  const query = db.select().from(competition).where(eq(competition.id, id));
  const rows = await (lock ? query.for("update") : query);
  const [stored] = await withValues(db, rows);
  return stored ?? null;
}

/** These competition rows with their values, in the same order. */
export async function withValues(
  db: AppDb,
  rows: readonly Competition[]
): Promise<StoredCompetition[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [groups, categories, keyDateRows] = await Promise.all([
    db
      .select()
      .from(competitionAgeGroup)
      .where(inArray(competitionAgeGroup.competitionId, ids))
      .orderBy(asc(competitionAgeGroup.position)),
    db
      .select({
        id: competitionCategory.id,
        competitionId: competitionCategory.competitionId,
        discipline: competitionCategory.discipline,
        ageGroupId: competitionCategory.ageGroupId,
      })
      .from(competitionCategory)
      .where(inArray(competitionCategory.competitionId, ids)),
    db
      .select({
        competitionId: competitionKeyDate.competitionId,
        kind: competitionKeyDate.kind,
        at: competitionKeyDate.at,
      })
      .from(competitionKeyDate)
      .where(inArray(competitionKeyDate.competitionId, ids)),
  ]);
  return rows.map((row) => {
    const rowGroups = groups.filter((group) => group.competitionId === row.id);
    const rowCategories = categories
      .filter((category) => category.competitionId === row.id)
      .map(({ id, discipline, ageGroupId }) => ({
        id,
        discipline,
        ageGroupId,
      }));
    return {
      row,
      ageGroups: rowGroups,
      categories: rowCategories,
      values: valuesOf(
        row,
        rowGroups,
        rowCategories,
        keyDateRows.filter((date) => date.competitionId === row.id)
      ),
    };
  });
}

function valuesOf(
  row: Competition,
  groups: readonly CompetitionAgeGroup[],
  categories: readonly { discipline: Discipline; ageGroupId: string }[],
  keyDateRows: readonly { kind: KeyDateKind; at: Date }[]
): CompetitionValues {
  const position = new Map(groups.map((group, index) => [group.id, index]));
  const keyDates: KeyDates = {};
  for (const { kind, at } of keyDateRows) keyDates[kind] = at;
  return {
    code: row.code,
    name: row.name,
    theme: row.theme,
    welfareMessage: row.welfareMessage,
    eligibility: row.eligibility,
    rules: row.rules,
    permittedMaterials: row.permittedMaterials,
    duration: row.duration,
    participation: row.participation,
    disciplines: DISCIPLINES.filter((d) => row.disciplines.includes(d)),
    ageGroups: groups.map(({ label, minAge, maxAge }) => ({
      label,
      minAge,
      maxAge,
    })),
    categories: categories
      .map((c) => ({
        discipline: c.discipline,
        group: position.get(c.ageGroupId)!,
      }))
      .sort(
        (a, b) =>
          DISCIPLINES.indexOf(a.discipline) -
            DISCIPLINES.indexOf(b.discipline) || a.group - b.group
      )
      .map(({ discipline, group }) => ({
        discipline,
        ageGroup: groups[group]!.label,
      })),
    ageCutoffDate: row.ageCutoffDate,
    digitalScope: row.digitalScope,
    shortlistPerCategory: row.shortlistPerCategory,
    schoolPositions: row.schoolPositions,
    physicalArtwork: physicalArtworkOf(row),
    publicDisplay: row.publicDisplay,
    auctionPermitted: row.auctionPermitted,
    keyDates,
  };
}

/** The competition row's columns for these values. */
export function columnsOf(values: CompetitionValues) {
  const { physicalArtwork } = values;
  return {
    code: values.code,
    name: values.name,
    theme: values.theme,
    welfareMessage: values.welfareMessage,
    eligibility: values.eligibility,
    rules: values.rules,
    permittedMaterials: values.permittedMaterials,
    duration: values.duration,
    participation: values.participation,
    disciplines: values.disciplines,
    ageCutoffDate: values.ageCutoffDate,
    digitalScope: values.digitalScope,
    shortlistPerCategory: values.shortlistPerCategory,
    schoolPositions: values.schoolPositions,
    physicalArtwork: physicalArtwork.kind,
    physicalArtworkTopN:
      physicalArtwork.kind === "top_n" ? physicalArtwork.count : null,
    publicDisplay: values.publicDisplay,
    auctionPermitted: values.auctionPermitted,
  };
}

/**
 * Writes a brand-new competition's age groups and categories (creation
 * and seeding). Edits to an existing competition go through
 * `planAgeGroupReconciliation` + `applyAgeGroupReconciliation` instead,
 * so rows already referenced by registrations or picks keep their ids.
 */
export async function replaceAgeGroups(
  tx: AppDb,
  competitionId: string,
  values: Pick<CompetitionValues, "ageGroups" | "categories">,
  now: Date
): Promise<void> {
  // Deleting the age groups deletes their categories too.
  await tx
    .delete(competitionAgeGroup)
    .where(eq(competitionAgeGroup.competitionId, competitionId));
  const groupIds = new Map<string, string>();
  if (values.ageGroups.length > 0) {
    await tx.insert(competitionAgeGroup).values(
      values.ageGroups.map((group, position) => {
        const id = uuidv7(now);
        groupIds.set(group.label, id);
        return { id, competitionId, position, ...group };
      })
    );
  }
  if (values.categories.length > 0) {
    await tx.insert(competitionCategory).values(
      values.categories.map(({ discipline, ageGroup }) => ({
        id: uuidv7(now),
        competitionId,
        discipline,
        ageGroupId: groupIds.get(ageGroup)!,
      }))
    );
  }
}

export type AgeGroupReconciliationRefusal =
  | { ok: false; error: "age_group_in_use"; ageGroups: string[] }
  | {
      ok: false;
      error: "category_in_use";
      categories: { discipline: Discipline; ageGroup: string }[];
    };

export type AgeGroupReconciliationPlan = {
  removedAgeGroupIds: string[];
  removedCategoryIds: string[];
  updates: {
    existing: CompetitionAgeGroup;
    target: AgeGroupInput;
    position: number;
  }[];
  inserts: {
    target: AgeGroupInput;
    position: number;
  }[];
  addedCategories: {
    discipline: Discipline;
    ageGroupIndex: number;
  }[];
};

const ACTIVE_REGISTRATION_STATUSES = [
  "enrolled",
  "confirmed",
  "pending_payment",
  "pending_guardian",
] as const;

const labelKey = (label: string) => label.trim().toLowerCase();

const categoryKey = (discipline: Discipline, ageGroupId: string) =>
  `${discipline}:${ageGroupId}`;

const rangesOverlap = (
  a: Pick<AgeGroupInput, "minAge" | "maxAge">,
  b: Pick<AgeGroupInput, "minAge" | "maxAge">
) => a.minAge <= b.maxAge && b.minAge <= a.maxAge;

/**
 * Matches incoming age groups to existing rows (preserving UUIDs) and
 * checks that no removed age group or category is still referenced by
 * registrations, entries, or school-round picks. Pure reads only, so a
 * refusal leaves the database untouched.
 */
export async function planAgeGroupReconciliation(
  tx: AppDb,
  competitionId: string,
  stored: Pick<StoredCompetition, "ageGroups" | "categories">,
  values: Pick<CompetitionValues, "ageGroups" | "categories">,
  incomingIds: readonly (string | undefined)[]
): Promise<
  { ok: true; plan: AgeGroupReconciliationPlan } | AgeGroupReconciliationRefusal
> {
  const existingGroups = stored.ageGroups;
  const matchedExisting = new Set<string>();
  const matchedByIndex = new Map<number, CompetitionAgeGroup>();

  // Pass 1: explicit database ids (preserved by the edit form).
  const existingById = new Map(existingGroups.map((g) => [g.id, g]));
  values.ageGroups.forEach((_group, index) => {
    const id = incomingIds[index];
    if (id === undefined) return;
    const found = existingById.get(id);
    if (found && !matchedExisting.has(found.id)) {
      matchedByIndex.set(index, found);
      matchedExisting.add(found.id);
    }
  });

  // Pass 2: case-insensitive label match for remaining rows.
  const existingByLabel = new Map<string, CompetitionAgeGroup>();
  for (const group of existingGroups) {
    if (!matchedExisting.has(group.id)) {
      existingByLabel.set(labelKey(group.label), group);
    }
  }
  values.ageGroups.forEach((group, index) => {
    if (matchedByIndex.has(index)) return;
    const found = existingByLabel.get(labelKey(group.label));
    if (found && !matchedExisting.has(found.id)) {
      matchedByIndex.set(index, found);
      matchedExisting.add(found.id);
    }
  });

  // Pass 3: when callers don't pass ids at all (direct API updates),
  // match renamed groups by unique exact age bounds or same position
  // with overlapping bounds so renaming in place never drops a row.
  const hasExplicitIds = incomingIds.some((id) => id !== undefined);
  if (!hasExplicitIds) {
    const unmatchedExisting = existingGroups.filter(
      (g) => !matchedExisting.has(g.id)
    );
    const unmatchedIncoming = values.ageGroups
      .map((group, index) => ({ group, index }))
      .filter(({ index }) => !matchedByIndex.has(index));

    const existingByBounds = new Map<string, CompetitionAgeGroup[]>();
    for (const group of unmatchedExisting) {
      const key = `${group.minAge}:${group.maxAge}`;
      (
        existingByBounds.get(key) ?? existingByBounds.set(key, []).get(key)!
      ).push(group);
    }
    const incomingByBounds = new Map<
      string,
      { group: AgeGroupInput; index: number }[]
    >();
    for (const item of unmatchedIncoming) {
      const key = `${item.group.minAge}:${item.group.maxAge}`;
      (
        incomingByBounds.get(key) ?? incomingByBounds.set(key, []).get(key)!
      ).push(item);
    }
    for (const [key, incomingItems] of incomingByBounds) {
      const existingItems = existingByBounds.get(key);
      if (incomingItems.length === 1 && existingItems?.length === 1) {
        const target = incomingItems[0]!;
        const existing = existingItems[0]!;
        matchedByIndex.set(target.index, existing);
        matchedExisting.add(existing.id);
      }
    }

    const stillUnmatchedExisting = existingGroups.filter(
      (g) => !matchedExisting.has(g.id)
    );
    for (const { group, index } of unmatchedIncoming) {
      if (matchedByIndex.has(index)) continue;
      const candidate = stillUnmatchedExisting.find(
        (existing) =>
          !matchedExisting.has(existing.id) &&
          existing.position === index &&
          rangesOverlap(existing, group)
      );
      if (candidate) {
        matchedByIndex.set(index, candidate);
        matchedExisting.add(candidate.id);
      }
    }
  }

  const removedAgeGroups = existingGroups.filter(
    (g) => !matchedExisting.has(g.id)
  );
  const updates: AgeGroupReconciliationPlan["updates"] = [];
  const inserts: AgeGroupReconciliationPlan["inserts"] = [];
  values.ageGroups.forEach((target, position) => {
    const existing = matchedByIndex.get(position);
    if (existing) updates.push({ existing, target, position });
    else inserts.push({ target, position });
  });

  const incomingIndexByLabel = new Map(
    values.ageGroups.map((group, index) => [labelKey(group.label), index])
  );
  const existingCategoryKeys = new Set(
    stored.categories.map((c) => categoryKey(c.discipline, c.ageGroupId))
  );
  const keptCategoryKeys = new Set<string>();
  const keptGroupIdsWithCategories = new Set<string>();
  const addedCategories: AgeGroupReconciliationPlan["addedCategories"] = [];

  for (const { discipline, ageGroup } of values.categories) {
    const ageGroupIndex = incomingIndexByLabel.get(labelKey(ageGroup))!;
    const matched = matchedByIndex.get(ageGroupIndex);
    if (matched) {
      const key = categoryKey(discipline, matched.id);
      keptCategoryKeys.add(key);
      keptGroupIdsWithCategories.add(matched.id);
      if (!existingCategoryKeys.has(key)) {
        addedCategories.push({ discipline, ageGroupIndex });
      }
    } else {
      addedCategories.push({ discipline, ageGroupIndex });
    }
  }

  const removedCategories = stored.categories.filter(
    (c) => !keptCategoryKeys.has(categoryKey(c.discipline, c.ageGroupId))
  );

  // Refuse removing any age group referenced by a registration (any status,
  // since withdrawn/cancelled rows still hold the foreign key).
  if (removedAgeGroups.length > 0) {
    const removedGroupIds = removedAgeGroups.map((g) => g.id);
    const usedGroupRows = await tx
      .selectDistinct({ ageGroupId: registration.ageGroupId })
      .from(registration)
      .where(inArray(registration.ageGroupId, removedGroupIds));
    const usedGroupIds = new Set(usedGroupRows.map((row) => row.ageGroupId));
    const inUseGroups = removedAgeGroups.filter((g) => usedGroupIds.has(g.id));
    if (inUseGroups.length > 0) {
      return {
        ok: false,
        error: "age_group_in_use",
        ageGroups: inUseGroups.map((g) => g.label),
      };
    }
  }

  // Refuse removing any category referenced by a school-round pick or an
  // existing entry, or stripping the last remaining category from a kept
  // age group that already has active registrations.
  if (removedCategories.length > 0) {
    const removedCategoryIds = removedCategories.map((c) => c.id);
    const removedCatAgeGroupIds = [
      ...new Set(removedCategories.map((c) => c.ageGroupId)),
    ];
    const emptiedKeptGroupIds = removedCatAgeGroupIds.filter(
      (id) => matchedExisting.has(id) && !keptGroupIdsWithCategories.has(id)
    );

    const [pickedRows, entryRows, strandedRows] = await Promise.all([
      tx
        .selectDistinct({ categoryId: schoolRoundPick.categoryId })
        .from(schoolRoundPick)
        .where(inArray(schoolRoundPick.categoryId, removedCategoryIds)),
      tx
        .selectDistinct({
          discipline: entry.discipline,
          ageGroupId: registration.ageGroupId,
        })
        .from(entry)
        .innerJoin(registration, eq(registration.id, entry.registrationId))
        .where(
          and(
            eq(entry.competitionId, competitionId),
            inArray(registration.ageGroupId, removedCatAgeGroupIds)
          )
        ),
      emptiedKeptGroupIds.length > 0
        ? tx
            .selectDistinct({ ageGroupId: registration.ageGroupId })
            .from(registration)
            .where(
              and(
                eq(registration.competitionId, competitionId),
                inArray(registration.ageGroupId, emptiedKeptGroupIds),
                inArray(registration.status, ACTIVE_REGISTRATION_STATUSES)
              )
            )
        : Promise.resolve([]),
    ]);

    const pickedIds = new Set(pickedRows.map((row) => row.categoryId));
    const entryKeys = new Set(
      entryRows.map((row) => categoryKey(row.discipline, row.ageGroupId))
    );
    const strandedGroupIds = new Set(strandedRows.map((row) => row.ageGroupId));

    const inUseCategories = removedCategories.filter(
      (c) =>
        pickedIds.has(c.id) ||
        entryKeys.has(categoryKey(c.discipline, c.ageGroupId)) ||
        strandedGroupIds.has(c.ageGroupId)
    );

    if (inUseCategories.length > 0) {
      const labelForGroupId = new Map(
        existingGroups.map((g) => [g.id, g.label])
      );
      for (const { existing, target } of updates) {
        labelForGroupId.set(existing.id, target.label);
      }
      const groupOrder = new Map(
        existingGroups.map((g, index) => [g.id, index])
      );
      return {
        ok: false,
        error: "category_in_use",
        categories: inUseCategories
          .toSorted(
            (a, b) =>
              DISCIPLINES.indexOf(a.discipline) -
                DISCIPLINES.indexOf(b.discipline) ||
              (groupOrder.get(a.ageGroupId) ?? 0) -
                (groupOrder.get(b.ageGroupId) ?? 0)
          )
          .map((c) => ({
            discipline: c.discipline,
            ageGroup: labelForGroupId.get(c.ageGroupId)!,
          })),
      };
    }
  }

  return {
    ok: true,
    plan: {
      removedAgeGroupIds: removedAgeGroups.map((g) => g.id),
      removedCategoryIds: removedCategories.map((c) => c.id),
      updates,
      inserts,
      addedCategories,
    },
  };
}

/**
 * Applies a validated reconciliation plan in place, preserving existing
 * age-group and category UUIDs. Uses temporary negative positions and
 * unique labels when reordering or swapping labels so non-deferrable
 * unique constraints never collide mid-update.
 */
export async function applyAgeGroupReconciliation(
  tx: AppDb,
  competitionId: string,
  plan: AgeGroupReconciliationPlan,
  now: Date
): Promise<void> {
  if (plan.removedCategoryIds.length > 0) {
    await tx
      .delete(competitionCategory)
      .where(inArray(competitionCategory.id, plan.removedCategoryIds));
  }
  if (plan.removedAgeGroupIds.length > 0) {
    await tx
      .delete(competitionAgeGroup)
      .where(inArray(competitionAgeGroup.id, plan.removedAgeGroupIds));
  }

  const needsStaging = plan.updates.filter(
    (u) =>
      u.existing.position !== u.position ||
      labelKey(u.existing.label) !== labelKey(u.target.label)
  );
  for (let i = 0; i < needsStaging.length; i++) {
    const item = needsStaging[i]!;
    await tx
      .update(competitionAgeGroup)
      .set({
        position: -(i + 1),
        label: `__reconcile__:${item.existing.id}:${uuidv7(now)}`,
      })
      .where(eq(competitionAgeGroup.id, item.existing.id));
  }

  const needsUpdate = plan.updates.filter(
    (u) =>
      u.existing.position !== u.position ||
      u.existing.label !== u.target.label ||
      u.existing.minAge !== u.target.minAge ||
      u.existing.maxAge !== u.target.maxAge
  );
  for (const item of needsUpdate) {
    await tx
      .update(competitionAgeGroup)
      .set({
        label: item.target.label,
        minAge: item.target.minAge,
        maxAge: item.target.maxAge,
        position: item.position,
      })
      .where(eq(competitionAgeGroup.id, item.existing.id));
  }

  const groupIdsByIndex = new Map<number, string>();
  for (const item of plan.updates) {
    groupIdsByIndex.set(item.position, item.existing.id);
  }
  if (plan.inserts.length > 0) {
    await tx.insert(competitionAgeGroup).values(
      plan.inserts.map(({ target, position }) => {
        const id = uuidv7(now);
        groupIdsByIndex.set(position, id);
        return {
          id,
          competitionId,
          position,
          label: target.label,
          minAge: target.minAge,
          maxAge: target.maxAge,
        };
      })
    );
  }

  if (plan.addedCategories.length > 0) {
    await tx.insert(competitionCategory).values(
      plan.addedCategories.map(({ discipline, ageGroupIndex }) => ({
        id: uuidv7(now),
        competitionId,
        discipline,
        ageGroupId: groupIdsByIndex.get(ageGroupIndex)!,
      }))
    );
  }
}

/** Replaces the competition's key dates with these. */
export async function replaceKeyDates(
  tx: AppDb,
  competitionId: string,
  dates: KeyDates
): Promise<void> {
  await tx
    .delete(competitionKeyDate)
    .where(eq(competitionKeyDate.competitionId, competitionId));
  const keyDates = orderedKeyDates(dates);
  if (keyDates.length > 0) {
    await tx
      .insert(competitionKeyDate)
      .values(keyDates.map(({ kind, at }) => ({ competitionId, kind, at })));
  }
}
