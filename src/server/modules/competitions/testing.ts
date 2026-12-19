// Shared set-up for the competitions module's unit-test tests: actors holding
// competition roles, and a competition manager's complete form. Test code
// only; nothing in the app imports it.

import { desc, eq } from "drizzle-orm";

import { COMPETITION_TERMS_DRAFT } from "@/content/legal/competition-terms-draft";
import type { Scope } from "@/server/access";
import type { Actor } from "@/server/actor";
import type { DbWithClock } from "@/server/db/app-db";
import {
  competition,
  competitionConsentDocument,
  competitionFee,
  consentDocument,
} from "@/server/db/schema";
import { parseConsentDocumentBody } from "@/server/modules/consent/domain/document-body";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import type { Harness } from "@/test/harness";

import { offeredRoutes } from "./domain/fees";
import { REQUIRED_DOCUMENT_PURPOSES } from "./domain/publish-rules";
import type { CompetitionFields } from "./fields";

/** A signed-in competition manager, global unless `scope` says otherwise. */
export async function signInManager(
  h: Harness,
  scope: Scope = { type: "global" },
  meta?: { ip?: string; userAgent?: string }
): Promise<Actor> {
  const user = await h.seed.member();
  await h.seed.grant(user, { role: "competition_manager", scope });
  return h.signIn(user, meta);
}

/** A signed-in user holding exactly `role` globally, or no role at all. */
export async function signInWith(
  h: Harness,
  role: "content_manager" | "super_admin" | "staff_admin" | null
): Promise<Actor> {
  const user = await h.seed.member();
  if (role) await h.seed.grant(user, { role, scope: { type: "global" } });
  return h.signIn(user);
}

/**
 * Everything a competition needs before it can be published, written the
 * way the edit form gives it back (trimmed, canonical order, IST dates).
 */
export function completeFields(
  overrides: Partial<CompetitionFields> = {}
): CompetitionFields {
  return {
    code: "NEIGH27",
    name: "Neighbours on My Street",
    theme:
      "An animal that shares your street, and one kind thing you do for it.",
    welfareMessage: "Every street animal deserves water, shade and kindness.",
    eligibility: "",
    rules: "One original artwork per participant. No AI-generated work.",
    permittedMaterials:
      "Pencil, crayon, watercolour or poster colour on A3 paper.",
    duration: "2 hours",
    participation: "both",
    disciplines: ["drawing", "painting"],
    ageGroups: [
      { label: "Group A", minAge: 5, maxAge: 8 },
      { label: "Group B", minAge: 9, maxAge: 12 },
    ],
    categories: [
      { discipline: "drawing", ageGroup: "Group A" },
      { discipline: "drawing", ageGroup: "Group B" },
      { discipline: "painting", ageGroup: "Group B" },
    ],
    ageCutoffDate: "2027-01-01",
    digitalScope: "shortlist_only",
    shortlistPerCategory: 6,
    schoolPositions: 3,
    physicalArtwork: { kind: "top_n", count: 4 },
    publicDisplay: true,
    auctionPermitted: false,
    keyDates: {
      registration_opens: "2027-01-15T10:00",
      registration_closes: "2027-02-15T23:59",
      submissions_close: "2027-02-28T23:59",
      school_round_closes: "2027-03-10T18:00",
    },
    ...overrides,
  };
}

/**
 * Seeds free fees (0n) for every route offered by `competitionId` and pins
 * published versions of the required consent documents (`competition_terms`,
 * `privacy_notice`, `participation`) so a draft can be published in tests
 * without recording extra audit entries.
 */
export async function seedPublishableTerms(
  h: DbWithClock,
  competitionId: string
): Promise<void> {
  const [row] = await h.db
    .select({ participation: competition.participation })
    .from(competition)
    .where(eq(competition.id, competitionId));
  if (!row) throw new Error(`Competition ${competitionId} not found`);

  const now = h.clock.now();
  const routes = offeredRoutes(row.participation);
  if (routes.length > 0) {
    await h.db
      .insert(competitionFee)
      .values(
        routes.map((route) => ({
          competitionId,
          route,
          amountMinor: 0n,
          updatedAt: now,
        }))
      )
      .onConflictDoNothing();
  }

  const { title: _title, ...body } = COMPETITION_TERMS_DRAFT;
  const parsed = parseConsentDocumentBody(body);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));

  for (const purpose of REQUIRED_DOCUMENT_PURPOSES) {
    const [existing] = await h.db
      .select({ id: consentDocument.id })
      .from(consentDocument)
      .where(eq(consentDocument.purpose, purpose))
      .orderBy(desc(consentDocument.version))
      .limit(1);
    const documentId =
      existing?.id ??
      (
        await h.db.transaction((tx) =>
          insertConsentDocumentVersion(
            tx,
            { now, publishedByUserId: null },
            {
              purpose,
              title: `Draft ${purpose}`,
              body: parsed.body,
              legalRevisionId: null,
            }
          )
        )
      ).id;
    await h.db
      .insert(competitionConsentDocument)
      .values({
        competitionId,
        purpose,
        consentDocumentId: documentId,
        attachedAt: now,
      })
      .onConflictDoNothing();
  }
}
