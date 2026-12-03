import { and, asc, eq, gt, isNull, lte } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import { signupAllowlistEntry } from "../../db/schema";
import {
  lockSignupPolicy,
  signupEmail,
  SIGNUP_ALLOWLIST_EMAIL,
} from "../../identity/signup-eligibility";
import { uuidv7 } from "../../ids";
import type { UseCaseContext } from "../../use-cases";
import { authorizeSettingsChangeIn } from "./use-cases";

const SIGNUP_ALLOWLIST_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;

type AllowlistContext = Pick<
  UseCaseContext,
  "db" | "clock" | "actor" | "appEnv" | "cipher" | "blindIndex"
>;

type AllowlistChange =
  | { ok: true; changed: boolean }
  | { ok: false; error: "invalid_email" | "invalid_entry" };

export async function listSignupAllowlist(ctx: AllowlistContext) {
  await authorize(ctx, "setting.view");
  const rows = await ctx.db
    .select({
      id: signupAllowlistEntry.id,
      emailCiphertext: signupAllowlistEntry.emailCiphertext,
      expiresAt: signupAllowlistEntry.expiresAt,
    })
    .from(signupAllowlistEntry)
    .where(
      and(
        gt(signupAllowlistEntry.expiresAt, ctx.clock.now()),
        isNull(signupAllowlistEntry.revokedAt)
      )
    )
    .orderBy(asc(signupAllowlistEntry.expiresAt), asc(signupAllowlistEntry.id));
  return rows.map(({ id, emailCiphertext, expiresAt }) => ({
    id,
    email: ctx.cipher.decrypt(SIGNUP_ALLOWLIST_EMAIL, emailCiphertext),
    expiresAt,
  }));
}

export async function addSignupAllowlistEntry(
  ctx: AllowlistContext,
  raw: unknown
): Promise<AllowlistChange> {
  await authorize(ctx, "setting.change");
  const email = typeof raw === "string" ? signupEmail(raw) : null;
  if (email === null) return { ok: false, error: "invalid_email" };

  return ctx.db.transaction(async (tx) => {
    const { role: actorRole } = await authorizeSettingsChangeIn(tx, ctx);
    await lockSignupPolicy(tx, "change");
    const now = ctx.clock.now();
    const expiresAt = new Date(now.getTime() + SIGNUP_ALLOWLIST_VALIDITY_MS);
    const emailCiphertext = ctx.cipher.encrypt(SIGNUP_ALLOWLIST_EMAIL, email);
    const emailHash = ctx.blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, email);
    // A renewed invitation gets a fresh opaque ID. Retention still governs the old one.
    await tx
      .update(signupAllowlistEntry)
      .set({ revokedAt: now })
      .where(
        and(
          eq(signupAllowlistEntry.emailHash, emailHash),
          isNull(signupAllowlistEntry.revokedAt),
          lte(signupAllowlistEntry.expiresAt, now)
        )
      );
    const [row] = await tx
      .insert(signupAllowlistEntry)
      .values({
        id: uuidv7(now),
        emailHash,
        emailCiphertext,
        createdAt: now,
        expiresAt,
      })
      .onConflictDoNothing()
      .returning({ id: signupAllowlistEntry.id });
    if (!row) return { ok: true, changed: false };
    await recordAudit(
      tx,
      ctx,
      {
        action: "signup_allowlist_entry.added",
        entity: { type: "signup_allowlist_entry", id: row.id },
        before: null,
        after: { expiresAt: expiresAt.toISOString() },
        actorRole,
      },
      { withoutRequestMeta: true }
    );
    return { ok: true, changed: true };
  });
}

export async function removeSignupAllowlistEntry(
  ctx: AllowlistContext,
  raw: unknown
): Promise<AllowlistChange> {
  await authorize(ctx, "setting.change");
  const parsed = z.uuid().safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid_entry" };
  return ctx.db.transaction(async (tx) => {
    const { role: actorRole } = await authorizeSettingsChangeIn(tx, ctx);
    await lockSignupPolicy(tx, "change");
    const [row] = await tx
      .update(signupAllowlistEntry)
      .set({ revokedAt: ctx.clock.now() })
      .where(
        and(
          eq(signupAllowlistEntry.id, parsed.data),
          isNull(signupAllowlistEntry.revokedAt)
        )
      )
      .returning({ id: signupAllowlistEntry.id });
    if (!row) return { ok: true, changed: false };
    await recordAudit(
      tx,
      ctx,
      {
        action: "signup_allowlist_entry.removed",
        entity: { type: "signup_allowlist_entry", id: row.id },
        before: null,
        after: null,
        actorRole,
      },
      { withoutRequestMeta: true }
    );
    return { ok: true, changed: true };
  });
}
