// What must be true before the helper opens to everyone, checked when a
// super admin changes `assistant.access` and again for every question, so
// taking a policy page down closes the helper with it.
//
// Loads under plain Node: relative imports only.

import { eq, sql } from "drizzle-orm";

import type { AppEnv } from "../../../lib/site";
import { grantsOf } from "../../access/grants";
import { isStaffRole } from "../../access/domain/roles";
import type { AppDb } from "../../db/app-db";
import { setting } from "../../db/schema";
import { hasPublishedSignupDocuments } from "../../identity/signup-eligibility";
import { factsKind } from "../cms/kinds/facts";
import { legalKind } from "../cms/kinds/legal";
import { revisionBodyOf } from "../cms/repository";
import { resolveSetting } from "../settings/values";
import { ASSISTANT_ACCESS_KEY, type AssistantAccess } from "./access";

/**
 * The id of the privacy page's section about the helper: written
 * `## Its title {#helper}` in the CMS.
 */
export const HELPER_PRIVACY_SECTION = "helper";

export type AssistantReadinessProblem =
  | "assistant_tables_missing"
  | "assistant_sign_off_required"
  | "assistant_documents_unpublished"
  | "assistant_privacy_section_missing"
  | "assistant_contact_missing";

/** Whether this release's migration has run: the site deploys before it. */
export async function hasAssistantTables(db: AppDb): Promise<boolean> {
  const [row] = await db
    .select({
      found: sql<boolean>`to_regclass('public.assistant_topic_day') is not null`,
    })
    .from(sql`(select 1) as one`);
  return row?.found === true;
}

/** Why production can't open the helper to everyone yet, or null. */
export async function everyoneProblem(
  db: AppDb,
  { signOffIssue, now }: { signOffIssue: number | null; now: Date }
): Promise<AssistantReadinessProblem | null> {
  if (signOffIssue === null || signOffIssue <= 0) {
    return "assistant_sign_off_required";
  }
  if (!(await hasPublishedSignupDocuments(db, now))) {
    return "assistant_documents_unpublished";
  }
  const [privacy, facts] = await Promise.all([
    revisionBodyOf(db, "legal_privacy", "published"),
    revisionBodyOf(db, "site_facts", "published"),
  ]);
  const { sections } = legalKind.sanitize(privacy?.body);
  if (!sections.some(({ id }) => id === HELPER_PRIVACY_SECTION)) {
    return "assistant_privacy_section_missing";
  }
  const contact = facts && factsKind.sanitize(facts.body);
  return contact?.email || contact?.phone ? null : "assistant_contact_missing";
}

/** Who the helper is open to now. Not ready for everyone means staff only. */
export async function openAccess(
  db: AppDb,
  { appEnv, now }: { appEnv: AppEnv; now: Date }
): Promise<AssistantAccess> {
  const [row] = await db
    .select({ value: setting.value, signOffIssue: setting.signOffIssue })
    .from(setting)
    .where(eq(setting.key, ASSISTANT_ACCESS_KEY));
  const access = resolveSetting(ASSISTANT_ACCESS_KEY, row, appEnv).value;
  if (access !== "everyone" || appEnv !== "production") return access;
  const problem = await everyoneProblem(db, {
    signOffIssue: row?.signOffIssue ?? null,
    now,
  });
  return problem === null ? "everyone" : "staff";
}

/**
 * Whether the helper is still on, holding the switch where it is until this
 * transaction ends: turning it off deletes every conversation, and none may
 * be written just after that.
 */
export async function isStillOn(tx: AppDb): Promise<boolean> {
  const [row] = await tx
    .select({ value: setting.value })
    .from(setting)
    .where(eq(setting.key, ASSISTANT_ACCESS_KEY))
    .for("share");
  return row !== undefined && row.value !== "off";
}

/** Whether this person may use the helper now. */
export async function isOpenTo(
  db: AppDb,
  userId: string,
  options: { appEnv: AppEnv; now: Date }
): Promise<boolean> {
  const access = await openAccess(db, options);
  if (access !== "staff") return access === "everyone";
  return (await grantsOf(db, userId)).some(({ role }) => isStaffRole(role));
}
