import { and, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";

import type { AppEnv } from "../../lib/site";
import type { BlindIndex } from "../crypto/blind-index";
import type { AppDb } from "../db/app-db";
import {
  cmsDocument,
  cmsRevision,
  setting,
  signupAllowlistEntry,
  user,
} from "../db/schema";
import { normaliseEmailAddress } from "../ports/email";
import { SIGNUP_MODE_KEY, signupMode, type SignupMode } from "./signup-mode";

export const SIGNUP_ALLOWLIST_EMAIL = "signup_allowlist_entry.email";

export function signupEmail(value: string): string | null {
  return (
    z.email().max(254).safeParse(normaliseEmailAddress(value)).data ?? null
  );
}

/** Privacy operations only match addresses verified under the subject's account. */
export async function signupAllowlistHashesForAccounts(
  db: AppDb,
  blindIndex: BlindIndex,
  accountIds: readonly string[]
) {
  if (accountIds.length === 0) return [];
  const accounts = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(
      and(inArray(user.id, [...accountIds]), eq(user.emailVerified, true))
    );
  return accounts.map(({ id, email }) => ({
    id,
    hash: blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, normaliseEmailAddress(email)),
  }));
}

/** Hold through account creation, or exclusively through a policy change. */
export async function lockSignupPolicy(db: AppDb, mode: "share" | "change") {
  await db.execute(
    mode === "share"
      ? sql`select pg_advisory_xact_lock_shared(343, 1)`
      : sql`select pg_advisory_xact_lock(343, 1)`
  );
}

export async function hasPublishedSignupDocuments(db: AppDb, now: Date) {
  const keys = ["legal_privacy", "legal_terms"];
  const rows = await db
    .select({ key: cmsDocument.key })
    .from(cmsDocument)
    .innerJoin(cmsRevision, eq(cmsRevision.documentId, cmsDocument.id))
    .where(
      and(
        inArray(cmsDocument.key, keys),
        eq(cmsRevision.status, "published"),
        lte(cmsRevision.publishedAt, now)
      )
    );
  return rows.length === keys.length;
}

/** Omit hasNativeInvitation to read the site's status without checking a visitor. */
export async function signupAccessMode(
  db: AppDb,
  {
    appEnv,
    now,
    hasNativeInvitation,
  }: {
    appEnv: AppEnv;
    now: Date;
    hasNativeInvitation?: boolean;
  }
): Promise<SignupMode> {
  const [policy] = await db
    .select({ value: setting.value, signOffIssue: setting.signOffIssue })
    .from(setting)
    .where(eq(setting.key, SIGNUP_MODE_KEY));
  const mode = signupMode(policy?.value, appEnv);
  if (
    appEnv === "production" &&
    mode !== "closed" &&
    ((mode === "listed" && hasNativeInvitation === false) ||
      policy?.signOffIssue == null ||
      !(await hasPublishedSignupDocuments(db, now)))
  ) {
    return "closed";
  }
  return mode;
}

type SignupEligibilityOptions = {
  appEnv: AppEnv;
  blindIndex: BlindIndex;
  now: Date;
  hasNativeInvitation?: boolean;
  forAccountCreation?: boolean;
};

/**
 * Read-only before sending a code. Before creating an account, call inside
 * its transaction with forAccountCreation so the check holds through commit.
 * At that point, hasNativeInvitation means WorkOS authenticated with a token.
 */
export async function allowedSignupMode(
  db: AppDb,
  address: string,
  {
    appEnv,
    blindIndex,
    now,
    hasNativeInvitation = false,
    forAccountCreation = false,
  }: SignupEligibilityOptions
): Promise<Exclude<SignupMode, "closed"> | null> {
  const email = signupEmail(address);
  if (email === null) return null;
  if (forAccountCreation) await lockSignupPolicy(db, "share");
  const mode = await signupAccessMode(db, { appEnv, now, hasNativeInvitation });
  if (mode === "closed") return null;
  if (mode === "open") return mode;
  const lookup = db
    .select({ id: signupAllowlistEntry.id })
    .from(signupAllowlistEntry)
    .where(
      and(
        eq(
          signupAllowlistEntry.emailHash,
          blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, email)
        ),
        gt(signupAllowlistEntry.expiresAt, now),
        isNull(signupAllowlistEntry.revokedAt)
      )
    );
  const [listed] = await (forAccountCreation ? lookup.for("share") : lookup);
  return listed ? mode : null;
}

export async function isSignupAllowed(
  db: AppDb,
  address: string,
  options: SignupEligibilityOptions
): Promise<boolean> {
  return (await allowedSignupMode(db, address, options)) !== null;
}
