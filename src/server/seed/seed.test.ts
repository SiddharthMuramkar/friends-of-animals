import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { fieldCryptoFor } from "@/server/crypto/keys";
import { user, communityMember } from "@/server/db/schema";
import { createTestDb } from "@/test/db";
import { FakeClock } from "@/test/fakes/clock";

import { SEED_ACCOUNTS } from "./accounts";
import { createSeedBuilders, seedPreview } from "./index";

async function seedDeps() {
  return {
    db: await createTestDb(),
    clock: new FakeClock(),
    ...fieldCryptoFor({ APP_ENV: "local" }),
    auth: { secret: "seed-test-secret-0123456789abcdef" },
  };
}

async function accounts(deps: Awaited<ReturnType<typeof seedDeps>>) {
  return deps.db
    .select({ id: user.id, email: user.email, name: user.name })
    .from(user)
    .orderBy(asc(user.email));
}

describe("seedPreview", () => {
  it("creates the preview accounts, including the dedicated Ledger Finance user", async () => {
    const deps = await seedDeps();
    await seedPreview(deps);

    expect((await accounts(deps)).map((account) => account.email)).toEqual([
      "adopter1@example.test",
      "adopter2@example.test",
      "adopter3@example.test",
      "adoption-coordinator@example.test",
      "artwork-verifier@example.test",
      "auction-artist@example.test",
      "auction-buyer-mobile@example.test",
      "auction-buyer@example.test",
      "auction-manager@example.test",
      "auction-mobile-artist@example.test",
      "auction-other-artist@example.test",
      "community-manager@example.test",
      "competition-manager-2@example.test",
      "competition-manager@example.test",
      "consent-publisher-desktop@example.test",
      "consent-publisher-mobile@example.test",
      "directory-applicant@example.test",
      "directory-foster@example.test",
      "directory-representative@example.test",
      "directory-rescuer@example.test",
      "dsl@example.test",
      "guardian1@example.test",
      "institution-admin@example.test",
      "institution-applicant@example.test",
      "judging-new@example.test",
      "judging-ready@example.test",
      "ledger-approver@example.test",
      "ledger-finance@example.test",
      "legal-publisher-desktop@example.test",
      "legal-publisher-mobile@example.test",
      "member1@example.test",
      "member2@example.test",
      "member3@example.test",
      "reports-participant@example.test",
      "scoring-judge-desktop@example.test",
      "scoring-judge-mobile@example.test",
      "scoring-participant-1@example.test",
      "scoring-participant-2@example.test",
      "scoring-participant-3@example.test",
      "super-admin@example.test",
      "teen1@example.test",
      "teen2@example.test",
      "template-editor-desktop@example.test",
      "template-editor-mobile@example.test",
      "volunteer1@example.test",
      "volunteer2@example.test",
    ]);
  });

  it("changes nothing when it runs again", async () => {
    const deps = await seedDeps();
    await seedPreview(deps);
    const first = await accounts(deps);

    deps.clock.advance({ days: 1 });
    await seedPreview(deps);

    expect(await accounts(deps)).toEqual(first);
  });

  it("keeps an account that already uses a seeded address", async () => {
    const deps = await seedDeps();
    const builders = createSeedBuilders(deps);
    const existing = await builders.member({
      email: SEED_ACCOUNTS.members[0].email,
    });

    await seedPreview(deps);

    const [account] = (await accounts(deps)).filter(
      ({ email }) => email === "member1@example.test"
    );
    expect(account?.id).toBe(existing.id);
    expect(
      await deps.db
        .select()
        .from(communityMember)
        .where(eq(communityMember.subjectUserId, existing.id))
    ).toEqual([]);
  });
});

describe("createSeedBuilders", () => {
  it("makes a different member every time", async () => {
    const builders = createSeedBuilders(await seedDeps());

    const first = await builders.member();
    const second = await builders.member();

    expect(first.id).not.toBe(second.id);
    expect(first.email).not.toBe(second.email);
    expect(first.email).toMatch(/@example\.test$/);
  });

  it("lets a test choose a member's details", async () => {
    const builders = createSeedBuilders(await seedDeps());

    const member = await builders.member({
      name: "Kavya Nair",
      email: " Kavya@Example.test ",
    });

    expect(member).toMatchObject({
      name: "Kavya Nair",
      email: "kavya@example.test",
    });
  });

  it("stamps accounts with the clock's time", async () => {
    const deps = await seedDeps();
    const member = await createSeedBuilders(deps).member();

    expect(member.createdAt).toEqual(deps.clock.now());
  });
});
