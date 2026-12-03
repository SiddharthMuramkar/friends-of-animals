import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { erasureRecord, user } from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createHarness } from "@/test/harness";

import { deleteApprovedWorkOSIdentity } from "./workos-erasure";

it("rechecks a hold and a changed link before calling the provider, then retries with redacted errors", async () => {
  const h = await createHarness();
  const member = await h.seed.member();
  const filed = await h.as(await h.signIn(member)).submitPrivacyRequest({
    type: "erasure",
    subject: { kind: "self" },
  });
  if (!filed.ok) throw new Error(filed.error);
  const [account] = await h.db
    .select({ providerUserId: user.workosUserId })
    .from(user)
    .where(eq(user.id, member.id));
  if (!account?.providerUserId)
    throw new Error("The synthetic account did not link");
  const proof = {
    providerUserId: account.providerUserId,
    formerUserId: member.id,
    privacyRequestId: filed.requestId,
  };
  const now = h.clock.now();
  await h.db.insert(erasureRecord).values({
    id: uuidv7(now),
    requestId: proof.privacyRequestId,
    subjectKind: "user",
    subjectId: proof.formerUserId,
    userIds: [proof.formerUserId],
    profileIds: [],
    outcome: "partially_completed",
    categories: [
      {
        key: "workos_identity",
        action: "delete",
        basis: null,
        until: null,
        count: 1,
      },
    ],
    erasedAt: now,
  });

  const provider = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(
      new Error("Synthetic provider error containing recipient@example.test")
    )
    .mockResolvedValue(undefined);
  const admin = h.as(await h.signIn(await h.seed.superAdmin()));
  const held = await admin.placeLegalHold({
    subjectType: "user",
    subjectId: member.id,
    reason: "Synthetic review",
  });
  if (!held.ok) throw new Error(held.error);
  await expect(
    deleteApprovedWorkOSIdentity(h.db, provider, proof)
  ).rejects.toThrow("WorkOS erasure deferred for legal hold");
  expect(provider).not.toHaveBeenCalled();
  await admin.releaseLegalHold({ holdId: held.holdId });

  await expect(
    deleteApprovedWorkOSIdentity(h.db, provider, proof)
  ).rejects.toThrow("WorkOS erasure link changed");
  expect(provider).not.toHaveBeenCalled();
  await h.db
    .update(user)
    .set({ workosUserId: null })
    .where(eq(user.id, member.id));
  await expect(
    deleteApprovedWorkOSIdentity(h.db, provider, proof)
  ).rejects.toThrow(/^WorkOS erasure failed$/);
  await expect(
    deleteApprovedWorkOSIdentity(h.db, provider, proof)
  ).resolves.toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(2);
  expect(provider).toHaveBeenLastCalledWith(
    proof.providerUserId,
    proof.formerUserId
  );
});
