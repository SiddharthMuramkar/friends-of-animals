import { eq } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";
import { erasureRecord, user } from "../../db/schema";
import { lockWorkOSIdentity } from "../../identity/workos-erasure-lock";
import type { IdentityErasure } from "../../ports/identity-provider";
import { activeLegalHolds, lockRetentionHolds } from "./holds";

export type ApprovedWorkOSErasure = {
  providerUserId: string;
  formerUserId: string;
  privacyRequestId: string;
};

/** Only a worker with the separately configured identity management capability may run this. */
export async function deleteApprovedWorkOSIdentity(
  db: AppDb,
  deleteIdentity: IdentityErasure["deleteIdentity"],
  { providerUserId, formerUserId, privacyRequestId }: ApprovedWorkOSErasure
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockRetentionHolds(tx);
    await lockWorkOSIdentity(tx, providerUserId);
    const [record] = await tx
      .select({
        userIds: erasureRecord.userIds,
        profileIds: erasureRecord.profileIds,
        categories: erasureRecord.categories,
      })
      .from(erasureRecord)
      .where(eq(erasureRecord.requestId, privacyRequestId));
    if (
      !record?.userIds.includes(formerUserId) ||
      !record.categories.some(
        ({ key, action }) => key === "workos_identity" && action === "delete"
      )
    ) {
      throw new Error("WorkOS erasure approval unavailable");
    }
    if (
      (await activeLegalHolds(tx)).some(
        ({ subjectType, subjectId }) =>
          (subjectType === "user" && record.userIds.includes(subjectId)) ||
          (subjectType === "participant_profile" &&
            record.profileIds.includes(subjectId))
      )
    ) {
      throw new Error("WorkOS erasure deferred for legal hold");
    }
    const [livingLink] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.workosUserId, providerUserId))
      .limit(1);
    if (livingLink) throw new Error("WorkOS erasure link changed");
    try {
      await deleteIdentity(providerUserId, formerUserId);
    } catch {
      throw new Error("WorkOS erasure failed");
    }
  });
}
