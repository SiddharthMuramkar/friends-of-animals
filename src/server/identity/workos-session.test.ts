import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { outbox, session, user } from "@/server/db/schema";
import { createHarness } from "@/test/harness";

import { endSessions } from "./session-mutations";

import {
  openLinkedWorkOSSession,
  readLinkedWorkOSSession,
  type VerifiedWorkOSSession,
} from "./workos-session";

const META = {
  ip: "2409:4060:2e0f:8a2b:6d4c:1f3e:9a7b:5c21",
  userAgent: "Test browser",
};

function claim(
  email: string,
  overrides?: Partial<VerifiedWorkOSSession>
): VerifiedWorkOSSession {
  return {
    providerUserId: "user_test_account",
    providerSessionId: "session_01H93ZY4F80QPBEZ1R5B2SHQG8",
    email,
    externalId: null,
    ...overrides,
  };
}

describe("linking a verified WorkOS session", () => {
  it("ends the local session and queues only its provider ID in one transaction", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const identity = claim(member.email);
    await openLinkedWorkOSSession(h, identity, member.email, META);

    await expect(
      h.db.transaction(async (tx) => {
        await endSessions(tx, h.clock, { userIds: [member.id] });
        throw new Error("test rollback");
      })
    ).rejects.toThrow("test rollback");
    expect(await readLinkedWorkOSSession(h, identity)).not.toBeNull();
    expect(await h.db.$count(outbox)).toBe(0);

    const selection = { userIds: [member.id] };
    await h.db.transaction((tx) => endSessions(tx, h.clock, selection));
    await h.db.transaction((tx) => endSessions(tx, h.clock, selection));
    expect(await readLinkedWorkOSSession(h, identity)).toBeNull();
    const deliveries = await h.db
      .select({ handler: outbox.handler, payload: outbox.payload })
      .from(outbox);
    expect(deliveries).toEqual([
      {
        handler: "identity.revoke_workos_session",
        payload: { providerSessionId: identity.providerSessionId },
      },
    ]);
  });

  it("links the verified email and keeps one FOA session per provider session", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const identity = claim(member.email.toUpperCase());
    const opened = await openLinkedWorkOSSession(
      h,
      identity,
      member.email,
      META
    );
    expect(opened).toMatchObject({
      userId: member.id,
      expiresAt: new Date("2027-02-14T04:30:00Z"),
    });
    expect(
      await openLinkedWorkOSSession(h, identity, member.email, META)
    ).toEqual(opened);
    expect(await readLinkedWorkOSSession(h, identity)).toEqual(opened);
    expect(await h.db.$count(session)).toBe(1);
    const [linkedAccount] = await h.db
      .select()
      .from(user)
      .where(eq(user.id, member.id));
    expect(linkedAccount?.workosUserId).toBe(identity.providerUserId);
    const [stored] = await h.db.select().from(session);
    expect(stored).toMatchObject({
      workosSessionId: identity.providerSessionId,
      ipAddress: "2409:4060:2e0f:8a2b:0000:0000:0000:0000",
    });
  });

  it("does not create or authenticate an unknown or unverified FOA account", async () => {
    const h = await createHarness();
    const pending = await h.seed.pendingEmailAccount({
      name: "Pending user",
      email: "pending@example.test",
    });
    for (const email of [pending.email, "unknown@example.test"]) {
      expect(
        await openLinkedWorkOSSession(h, claim(email), email, META)
      ).toBeNull();
    }
    expect(await h.db.$count(user)).toBe(1);
    expect(await h.db.$count(session)).toBe(0);
  });

  it("rejects mismatched email, foreign external ID, and conflicting links", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const other = await h.seed.member();
    const identity = claim(member.email);
    expect(
      await openLinkedWorkOSSession(h, identity, other.email, META)
    ).toBeNull();
    expect(
      await openLinkedWorkOSSession(
        h,
        { ...identity, externalId: other.id },
        member.email,
        META
      )
    ).toBeNull();
    expect(
      await openLinkedWorkOSSession(h, identity, member.email, META)
    ).not.toBeNull();
    expect(
      await openLinkedWorkOSSession(
        h,
        { ...identity, providerUserId: "user_test_other" },
        member.email,
        META
      )
    ).toBeNull();
    expect(
      await openLinkedWorkOSSession(h, claim(other.email), other.email, META)
    ).toBeNull();
    expect(await h.db.$count(session)).toBe(1);
  });

  it("caps staff sessions and never recreates a deleted session on read", async () => {
    const h = await createHarness();
    const staff = await h.seed.superAdmin();
    const identity = claim(staff.email, { externalId: staff.id });
    const opened = await openLinkedWorkOSSession(
      h,
      identity,
      staff.email,
      META
    );
    expect(opened?.expiresAt).toEqual(new Date("2027-01-15T16:30:00Z"));
    h.clock.advance({ hours: 12 });
    expect(await readLinkedWorkOSSession(h, identity)).toBeNull();
    await h.db.delete(session);
    expect(await readLinkedWorkOSSession(h, identity)).toBeNull();
    expect(await h.db.$count(session)).toBe(0);
  });
});
