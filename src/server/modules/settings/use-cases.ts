// The settings use cases, for a super admin:
//
//   listSettings()               → every setting, its value and last change
//   changeSetting({ key, value }) → stores the value and audits the change
//
// A change runs in one transaction: it locks the acting user's row and
// checks them again (so a revoke of their role that commits meanwhile
// counts), then locks the setting's row, so concurrent changes queue and
// each audit entry's before and after are exact.
//
// Loads under plain Node: relative imports only, no "server-only".

import { eq } from "drizzle-orm";

import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import { setting, user } from "../../db/schema";
import { uuidv7 } from "../../ids";
import { lockSignupPolicy } from "../../identity/signup-eligibility";
import { SIGNUP_MODE_KEY } from "../../identity/signup-mode";
import { emit } from "../../outbox/emit";
import { endSuspendedSessions } from "../../identity/suspension";
import { SUSPENSION_KEY } from "../../identity/suspension-fields";
import { ASSISTANT_ACCESS_KEY } from "../assistant/access";
import { forgetChatsWithin } from "../assistant/chat";
import { isReminderOffsetSetting } from "../reminders/offset-settings";
import type { UseCaseContext } from "../../use-cases";
import { isSettingKey, SETTINGS } from "./catalogue";
import type { SettingInput } from "./definition";
import {
  checkSettingReadiness,
  type SettingReadinessProblem,
} from "./readiness";
import {
  decideSettingChange,
  resolveAllSettings,
  resolveSetting,
  type ResolvedSetting,
  type SettingValueProblem,
} from "./values";

/** What the settings use cases use: the database, the clock and the actor. */
export type SettingsContext = Pick<
  UseCaseContext,
  "db" | "clock" | "actor" | "appEnv"
>;

/** One setting as the settings screen shows it. */
export type SettingView = ResolvedSetting & {
  input: SettingInput;
  /** When someone last stored a value; null while none is stored. */
  updatedAt: Date | null;
  /** Who stored it; null for seed data or once their account is gone. */
  updatedBy: { id: string; name: string } | null;
  signOffIssue?: number;
};

/** Every setting, in catalogue order. */
export async function listSettings(
  ctx: SettingsContext
): Promise<SettingView[]> {
  await authorize(ctx, "setting.view");
  const rows = await ctx.db
    .select({
      key: setting.key,
      value: setting.value,
      signOffIssue: setting.signOffIssue,
      updatedAt: setting.updatedAt,
      updatedById: user.id,
      updatedByName: user.name,
    })
    .from(setting)
    .leftJoin(user, eq(user.id, setting.updatedByUserId));
  const byKey = new Map(rows.map((row) => [row.key, row] as const));
  return resolveAllSettings(rows, ctx.appEnv).map((resolved) => {
    const row = byKey.get(resolved.key);
    return {
      ...resolved,
      input: SETTINGS[resolved.key].input,
      ...(row?.signOffIssue == null ? {} : { signOffIssue: row.signOffIssue }),
      updatedAt: row?.updatedAt ?? null,
      updatedBy:
        row?.updatedById && row.updatedByName !== null
          ? { id: row.updatedById, name: row.updatedByName }
          : null,
    };
  });
}

export type ChangeSettingInput = {
  key: string;
  value: unknown;
  signOffIssue?: unknown;
};

export type ChangeSettingResult =
  /** `changed` is false when the value already applied: nothing stored. */
  | { ok: true; changed: boolean }
  | { ok: false; error: "unknown_setting" }
  | { ok: false; error: "not_ready"; reason: SettingReadinessProblem }
  | { ok: false; error: "invalid_value"; problem: SettingValueProblem };

/**
 * Locks the acting user's row until the transaction ends, then checks
 * them again. A revoke of their role locks the same row, so it either
 * commits first and this check refuses, or waits for this change.
 */
export async function authorizeSettingsChangeIn(
  tx: AppDb,
  ctx: SettingsContext
) {
  if (ctx.actor.kind === "user") {
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, ctx.actor.userId))
      .for("share");
  }
  return authorize(
    { db: tx, clock: ctx.clock, actor: ctx.actor },
    "setting.change"
  );
}

/**
 * Sets `key` to `value`, checked against the setting's schema, and records
 * the change in the audit log. Submitting the value that already applies
 * stores and records nothing, unless the stored value no longer passes the
 * schema: then the submitted value replaces it.
 */
export async function changeSetting(
  ctx: SettingsContext,
  input: ChangeSettingInput
): Promise<ChangeSettingResult> {
  await authorize(ctx, "setting.change");
  const { key } = input;
  if (!isSettingKey(key)) return { ok: false, error: "unknown_setting" };
  return ctx.db.transaction(async (tx) => {
    const { role: actorRole } = await authorizeSettingsChangeIn(tx, ctx);
    if (key === SIGNUP_MODE_KEY) await lockSignupPolicy(tx, "change");
    const now = ctx.clock.now();
    const updatedByUserId = ctx.actor.kind === "user" ? ctx.actor.userId : null;
    // Twice at most: if another change stores this setting's first value
    // between the read and the insert, the insert does nothing, and the
    // second pass reads that value, locked.
    for (let pass = 0; pass < 2; pass++) {
      const [row] = await tx
        .select({ value: setting.value, signOffIssue: setting.signOffIssue })
        .from(setting)
        .where(eq(setting.key, key))
        .for("update");
      const current = resolveSetting(key, row, ctx.appEnv);
      const decision = decideSettingChange(current, input.value);
      if (!decision.ok) return decision;
      const value = decision.changed ? decision.value : current.value;
      const previousIssue = row?.signOffIssue ?? null;
      const readiness = await checkSettingReadiness(tx, {
        key,
        appEnv: ctx.appEnv,
        previous: current.value,
        next: value,
        previousIssue,
        suppliedIssue: input.signOffIssue,
        now,
      });
      if (!readiness.ok) return readiness;
      const signOffIssue = readiness.signOffIssue;
      if (!decision.changed && signOffIssue === previousIssue) {
        return { ok: true, changed: false } as const;
      }

      // While the setting still says it is on: nothing reads the table later.
      if (key === ASSISTANT_ACCESS_KEY && value === "off") {
        await forgetChatsWithin(tx, "everyone");
      }

      const stored = { value, signOffIssue, updatedByUserId, updatedAt: now };
      const written = row
        ? await tx
            .update(setting)
            .set(stored)
            .where(eq(setting.key, key))
            .returning({ key: setting.key })
        : await tx
            .insert(setting)
            .values({ key, ...stored })
            .onConflictDoNothing()
            .returning({ key: setting.key });
      if (written.length === 0) continue;
      if (key === SUSPENSION_KEY && value === true) {
        await endSuspendedSessions(tx, ctx.clock);
      }

      await recordAudit(tx, ctx, {
        action: "setting.changed",
        entity: { type: "setting", id: key },
        before: {
          value: current.value,
          source: current.source,
          ...(previousIssue === null ? {} : { signOffIssue: previousIssue }),
        },
        after: {
          value,
          ...(signOffIssue === null && previousIssue === null
            ? {}
            : { signOffIssue }),
        },
        actorRole,
      });
      if (isReminderOffsetSetting(key)) {
        const runId = uuidv7(now);
        await emit(tx, ctx.clock, {
          type: "nightly.reminders_sync",
          aggregate: { type: "nightly_run", id: runId },
          payload: {
            occurrence: now.toISOString(),
            runId,
            phase: 0,
            offsetKey: key,
          },
        });
      }
      return { ok: true, changed: true } as const;
    }
    throw new Error("Could not lock the setting's row");
  });
}
