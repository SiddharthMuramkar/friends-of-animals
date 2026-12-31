import { and, eq, isNotNull } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import { secondFactor, user, userRole } from "../../db/schema";
import type { Deps } from "../../deps";
import { ownerNotSuspended } from "../../identity/suspension";
import { readSetting } from "../settings/read";

type IntakeConfig = Pick<Deps, "appEnv" | "emailReady">;

export async function safeguardingIntakeStatus(
  db: AppDb,
  { appEnv, emailReady }: IntakeConfig,
  lock?: "share"
) {
  if (appEnv !== "production") return "open";
  if (
    !(await readSetting(
      db,
      "safeguarding.reportFormApproved",
      lock ? { lock } : undefined
    ))
  ) {
    return "approval_required";
  }
  if (!emailReady) return "email_unavailable";

  const [lead] = await db
    .select({ id: user.id })
    .from(userRole)
    .innerJoin(user, eq(user.id, userRole.userId))
    .innerJoin(secondFactor, eq(secondFactor.userId, user.id))
    .where(
      and(
        eq(userRole.role, "safeguarding_lead"),
        eq(userRole.scopeType, "global"),
        eq(user.emailVerified, true),
        isNotNull(secondFactor.confirmedAt),
        await ownerNotSuspended(db, user.id)
      )
    )
    .limit(1);
  return lead ? "open" : "lead_unavailable";
}
