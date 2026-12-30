import { desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { accountSuspension, auditLog, session, user } from "@/server/db/schema";
import { published, representative } from "@/server/modules/adoption/testing";
import { dropNewTables } from "@/server/modules/privacy/requests/subject-data/testing";
import { createHarness, type Harness } from "@/test/harness";
import { emailCodeProof } from "@/test/human-check";

const REASON = "Sells puppies through a rescue listing; reported on 4 January.";

async function superAdmin(h: Harness) {
  const account = await h.seed.superAdmin();
  return { account, actor: await h.signIn(account) };
}

/** Suspending switched on, with a fresh super admin. */
async function setup(options: Parameters<typeof createHarness>[0] = {}) {
  const h = await createHarness(options);
  await h.settings.set("accounts.suspensionEnabled", true);
  return { h, admin: await superAdmin(h) };
}

async function signInByCode(h: Harness, email: string) {
  const visitor = h.as(h.visitor());
  await visitor.requestEmailCode({
    email,
    humanCheck: await emailCodeProof(h),
  });
  const code = h.email.codeFor(email);
  if (!code) throw new Error("No code was sent");
  return visitor.verifyEmailCode({ intent: "sign-in", email, code });
}

describe("suspendAccount", () => {
  it("ends the person's sessions, keeps them out, and lets them back once lifted", async () => {
    const { h, admin } = await setup();
    const member = await h.seed.member();
    await h.signIn(member);
    const browser = h.cookies.header();

    expect(
      await h
        .as(admin.actor)
        .suspendAccount({ userId: member.id, reason: `  ${REASON} ` })
    ).toEqual({ ok: true });

    expect((await h.currentActor(undefined, browser)).kind).toBe("visitor");
    expect(await h.db.$count(session, eq(session.userId, member.id))).toBe(0);
    expect(await signInByCode(h, member.email)).toEqual({
      ok: false,
      error: "account_suspended",
    });
    expect(await h.db.$count(session, eq(session.userId, member.id))).toBe(0);

    expect(
      await h.as(admin.actor).getAccountSuspension({ userId: member.id })
    ).toEqual({
      open: true,
      current: {
        reason: REASON,
        suspendedAt: expect.any(Date),
        suspendedBy: admin.account.name,
      },
    });

    expect(
      await h.as(admin.actor).liftSuspension({ userId: member.id })
    ).toEqual({ ok: true });
    expect(await signInByCode(h, member.email)).toMatchObject({ ok: true });
    expect(
      await h.as(admin.actor).getAccountSuspension({ userId: member.id })
    ).toEqual({ open: true, current: null });
    // The record of it stays, and they can be suspended again.
    expect(
      await h
        .as(admin.actor)
        .suspendAccount({ userId: member.id, reason: REASON })
    ).toEqual({ ok: true });
    expect(await h.db.$count(accountSuspension)).toBe(2);
  });

  it("keeps a suspended person out through Google, and through sign-up", async () => {
    const email = "asha@example.test";
    const { h, admin } = await setup({ googleEmail: email });
    await h.settings.set("auth.googleSignIn", true);
    const member = await h.seed.member({ email });
    await h
      .as(admin.actor)
      .suspendAccount({ userId: member.id, reason: REASON });

    for (const intent of ["sign-in", "sign-up"] as const) {
      const start = await h.as(h.visitor()).startGoogleSignIn({
        state: "state",
        redirectUri: "https://foa.example.test/sign-in/google/callback",
        intent,
      });
      if (!start.ok) throw new Error(`Could not start: ${start.error}`);
      const code = new URL(start.url).searchParams.get("code")!;
      expect(
        await h.as(h.visitor()).completeGoogleSignIn({ code, intent }),
        intent
      ).toEqual({ ok: false, error: "account_suspended" });
    }

    const visitor = h.as(h.visitor());
    const signUp = { intent: "sign-up", email, name: "Asha" } as const;
    await visitor.requestEmailCode({
      ...signUp,
      humanCheck: await emailCodeProof(h),
    });
    expect(
      await visitor.verifyEmailCode({
        ...signUp,
        code: h.email.codeFor(email)!,
      })
    ).toEqual({ ok: false, error: "account_suspended" });
    expect(await h.db.$count(user, eq(user.email, email))).toBe(1);
  });

  it("records who did it, and never the reason in the clear", async () => {
    const { h, admin } = await setup();
    const member = await h.seed.member();
    await h
      .as(admin.actor)
      .suspendAccount({ userId: member.id, reason: REASON });
    await h.as(admin.actor).liftSuspension({ userId: member.id });

    const entries = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, member.id))
      .orderBy(desc(auditLog.id));
    expect(entries).toMatchObject([
      {
        action: "account.suspension_lifted",
        actorUserId: admin.account.id,
        actorRole: "super_admin",
      },
      {
        action: "account.suspended",
        actorUserId: admin.account.id,
        actorRole: "super_admin",
        entityType: "user",
      },
    ]);
    const raw = await h.db.$client.query("select * from account_suspension");
    expect(JSON.stringify([raw.rows, entries])).not.toContain("puppies");
  });

  it("is only for a super admin with a fresh second factor", async () => {
    const { h, admin } = await setup();
    const member = await h.seed.member();
    const input = { userId: member.id, reason: REASON };

    const staff = await h.seed.member();
    await h.seed.grant(staff, {
      role: "staff_admin",
      scope: { type: "global" },
    });
    const staffActor = await h.signIn(staff);
    const other = await h.signIn(await h.seed.member());
    for (const actor of [staffActor, other, h.visitor()]) {
      await expect(h.as(actor).suspendAccount(input)).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(
        h.as(actor).liftSuspension({ userId: member.id })
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    // Staff who help people can see why; a member can't.
    await expect(
      h.as(staffActor).getAccountSuspension({ userId: member.id })
    ).resolves.toEqual({ open: true, current: null });
    await expect(
      h.as(other).getAccountSuspension({ userId: member.id })
    ).rejects.toMatchObject({ code: "forbidden" });

    h.clock.advance({ hours: 1 });
    await expect(h.as(admin.actor).suspendAccount(input)).rejects.toMatchObject(
      { code: "step_up_required" }
    );
    expect(await h.db.$count(accountSuspension)).toBe(0);
  });

  it("refuses the admin themselves, a stranger, a repeat and an empty reason", async () => {
    const { h, admin } = await setup();
    const app = h.as(admin.actor);
    const member = await h.seed.member();

    // Differently cased: still them.
    expect(
      await app.suspendAccount({
        userId: admin.account.id.toUpperCase(),
        reason: REASON,
      })
    ).toEqual({ ok: false, error: "cannot_suspend_self" });
    expect(
      await app.suspendAccount({
        userId: "01938a00-0000-7000-8000-00000000dead",
        reason: REASON,
      })
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await app.suspendAccount({ userId: member.id, reason: "   " })
    ).toEqual({ ok: false, error: "invalid_input", fields: ["reason"] });
    expect(await app.liftSuspension({ userId: member.id })).toEqual({
      ok: false,
      error: "not_suspended",
    });
    await app.suspendAccount({ userId: member.id, reason: REASON });
    expect(
      await app.suspendAccount({ userId: member.id, reason: "Again" })
    ).toEqual({ ok: false, error: "already_suspended" });
    expect(await h.db.$count(accountSuspension)).toBe(1);
  });

  it("always leaves a super admin who can sign in", async () => {
    const { h, admin } = await setup();
    const second = await superAdmin(h);

    expect(
      await h
        .as(admin.actor)
        .suspendAccount({ userId: second.account.id, reason: REASON })
    ).toEqual({ ok: true });
    // The suspended one's session has ended, and its second factor with it,
    // so they can't answer in kind.
    await expect(
      h
        .as(second.actor)
        .suspendAccount({ userId: admin.account.id, reason: REASON })
    ).rejects.toMatchObject({ code: "step_up_required" });
    // Nor does their role count as someone left to manage roles, though it
    // can be taken from them.
    const superAdminRole = (userId: string) =>
      ({ userId, role: "super_admin", scope: { type: "global" } }) as const;
    expect(
      await h.as(admin.actor).revokeRole(superAdminRole(admin.account.id))
    ).toEqual({ ok: false, error: "last_super_admin" });
    expect(
      await h.as(admin.actor).revokeRole(superAdminRole(second.account.id))
    ).toMatchObject({ ok: true, changed: true });
  });
});

describe("what a suspended account lists", () => {
  it("leaves the directory and the adoption pages, and comes back when lifted", async () => {
    const { h, admin } = await setup();
    const rep = await representative(h, "verified", { name: "Paws Trust" });
    const other = await representative(h, "verified", { name: "Tails Pune" });
    const bruno = await published(h, rep);
    const theirs = await published(h, other);
    const reader = h.as(h.visitor());
    const applicant = h.as(await h.signIn(await h.seed.member()));

    async function shown() {
      const [search, near, slugs, page, browse, animalSlugs] =
        await Promise.all([
          reader.searchListings({}),
          reader.searchListings({ q: "Paws" }),
          reader.publicListingSlugs(),
          reader.getPublicListing({ slug: rep.slug }),
          reader.browseAdoptableAnimals(),
          reader.adoptableAnimalSlugs(),
        ]);
      const animal = await reader.getAdoptableAnimal({ slug: bruno.slug });
      const photo = await reader.readAdoptionPhoto({
        photoId: bruno.photoId,
        kind: "thumb_320",
      });
      const form = await applicant.adoptionApplicationForm({
        slug: bruno.slug,
      });
      return {
        search: search.ok && search.results.map((r) => r.listing.slug).sort(),
        named: near.ok && near.results.length,
        slugs: [...slugs].sort(),
        page: page.ok,
        browse: browse.animals.map((a) => a.slug).sort(),
        animalSlugs: [...animalSlugs].sort(),
        animal: animal.ok,
        photo: photo.ok,
        form: form.ok,
      };
    }
    const everything = {
      search: [other.slug, rep.slug].sort(),
      named: 1,
      slugs: [other.slug, rep.slug].sort(),
      page: true,
      browse: [bruno.slug, theirs.slug].sort(),
      animalSlugs: [bruno.slug, theirs.slug].sort(),
      animal: true,
      photo: true,
      form: true,
    };
    expect(await shown()).toEqual(everything);

    await h
      .as(admin.actor)
      .suspendAccount({ userId: rep.owner.id, reason: REASON });
    expect(await shown()).toEqual({
      search: [other.slug],
      named: 0,
      slugs: [other.slug],
      page: false,
      browse: [theirs.slug],
      animalSlugs: [theirs.slug],
      animal: false,
      photo: false,
      form: false,
    });

    await h.as(admin.actor).liftSuspension({ userId: rep.owner.id });
    expect(await shown()).toEqual(everything);
  });
});

describe("while suspending is switched off", () => {
  it("does nothing, and never touches the table, which may not exist yet", async () => {
    const h = await createHarness();
    const admin = await superAdmin(h);
    const rep = await representative(h);
    // As on a deployment whose migration hasn't run.
    await h.db.$client.query("drop table account_suspension");

    expect(await signInByCode(h, rep.owner.email)).toMatchObject({ ok: true });
    const reader = h.as(h.visitor());
    expect(await reader.publicListingSlugs()).toEqual([rep.slug]);
    expect(await reader.searchListings({})).toMatchObject({ ok: true });
    expect(await reader.browseAdoptableAnimals()).toMatchObject({
      animals: [],
    });
    expect(await reader.adoptableAnimalSlugs()).toEqual([]);
    expect(await reader.listPublishedSuccessStories()).toEqual([]);

    const app = h.as(admin.actor);
    const input = { userId: rep.owner.id, reason: REASON };
    expect(await app.getAccountSuspension(input)).toEqual({
      open: false,
      current: null,
    });
    expect(await app.suspendAccount(input)).toEqual({
      ok: false,
      error: "suspension_off",
    });
    expect(await app.liftSuspension(input)).toEqual({
      ok: false,
      error: "suspension_off",
    });
    expect(
      await app.revokeRole({
        userId: admin.account.id,
        role: "super_admin",
        scope: { type: "global" },
      })
    ).toEqual({ ok: false, error: "last_super_admin" });
  });
});

describe("switching suspending on", () => {
  const turn = async (h: Harness, on: boolean) =>
    h
      .as(await h.signIn(await h.seed.superAdmin()))
      .changeSetting({ key: "accounts.suspensionEnabled", value: on });

  it("is refused before this release's migration has run", async () => {
    const h = await createHarness();
    await dropNewTables(h.db);
    expect(await turn(h, true)).toEqual({
      ok: false,
      error: "not_ready",
      reason: "assistant_tables_missing",
    });
    expect(await signInByCode(h, (await h.seed.member()).email)).toMatchObject({
      ok: true,
    });
  });

  it("signs out whoever came back in while it was off, and nobody else", async () => {
    const { h, admin } = await setup();
    const suspended = await h.seed.member();
    const lifted = await h.seed.member();
    for (const { id: userId } of [suspended, lifted]) {
      await h.as(admin.actor).suspendAccount({ userId, reason: REASON });
    }
    await h.as(admin.actor).liftSuspension({ userId: lifted.id });
    expect(await turn(h, false)).toMatchObject({ ok: true, changed: true });
    await h.signIn(suspended);
    await h.signIn(lifted);

    expect(await turn(h, true)).toMatchObject({ ok: true, changed: true });
    const open = (userId: string) =>
      h.db.$count(session, eq(session.userId, userId));
    expect(await open(suspended.id)).toBe(0);
    expect(await open(lifted.id)).toBe(1);
  });
});
