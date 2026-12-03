import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { auditLog, setting, signupAllowlistEntry } from "@/server/db/schema";
import { collectSubjectData } from "@/server/modules/privacy/requests/subject-data/collect";
import { EXPIRED_SIGNUP_ALLOWLIST } from "@/server/modules/privacy/policies/signup-allowlist";
import { changeSetting } from "@/server/modules/settings/use-cases";
import { createHarness, type Harness } from "@/test/harness";

import { isSignupAllowed } from "./signup-eligibility";

const EMAIL = "signup-eligible@example.test";
const OTHER = "signup-other@example.test";
const KEY = "auth.signupMode";

function eligibility(h: Harness) {
  return {
    blindIndex: h.deps.blindIndex,
    now: h.clock.now(),
    appEnv: "production" as const,
  };
}

async function publishSigningPages(h: Harness) {
  const account = await h.seed.member();
  await h.seed.grant(account, {
    role: "content_manager",
    scope: { type: "global" },
  });
  const manager = h.as(await h.signIn(account));
  for (const key of ["legal_privacy", "legal_terms"] as const) {
    const draft = await manager.saveDraft({
      key,
      body: {
        short: [["Synthetic notice."]],
        sections: [
          {
            id: "notice",
            title: "Notice",
            blocks: [{ p: ["Synthetic notice."] }],
          },
        ],
      },
    });
    if (!draft.ok) throw new Error("Could not save the synthetic legal draft.");
    expect(
      await manager.publishRevision({ revisionId: draft.revisionId })
    ).toMatchObject({ ok: true });
  }
}

it("allows local signup and keeps production signup closed without launch readiness", async () => {
  const h = await createHarness();
  const input = { blindIndex: h.deps.blindIndex, now: h.clock.now() };

  expect(
    await isSignupAllowed(h.db, "person@example.test", {
      ...input,
      appEnv: "local",
    })
  ).toBe(true);
  expect(
    await isSignupAllowed(h.db, "person@example.test", {
      ...input,
      appEnv: "production",
    })
  ).toBe(false);
});

it("requires published legal pages and recorded sign-off for production signup, then admits only listed live addresses", async () => {
  const h = await createHarness();
  const actor = await h.signIn(await h.seed.superAdmin());
  const ctx = { ...h.deps, appEnv: "production" as const, actor };
  const settingInput = { key: KEY, value: "listed" };
  expect(await changeSetting(ctx, settingInput)).toMatchObject({
    ok: false,
    reason: "sign_off_required",
  });
  expect(
    await changeSetting(ctx, { ...settingInput, signOffIssue: "#439" })
  ).toMatchObject({
    ok: false,
    reason: "signup_documents_unpublished",
  });
  expect(
    await h.db.select().from(setting).where(eq(setting.key, KEY))
  ).toHaveLength(0);

  await publishSigningPages(h);
  expect(
    await changeSetting(ctx, { ...settingInput, signOffIssue: "#439" })
  ).toEqual({ ok: true, changed: true });
  const admin = h.as(actor);
  expect(await admin.addSignupAllowlistEntry(EMAIL.toUpperCase())).toEqual({
    ok: true,
    changed: true,
  });
  expect(await admin.addSignupAllowlistEntry(EMAIL)).toEqual({
    ok: true,
    changed: false,
  });
  expect(await isSignupAllowed(h.db, EMAIL, eligibility(h))).toBe(true);
  expect(await isSignupAllowed(h.db, OTHER, eligibility(h))).toBe(false);
  const [stored] = await h.db.select().from(signupAllowlistEntry);
  expect(JSON.stringify(stored)).not.toContain(EMAIL);
  const audits = await h.db.select().from(auditLog);
  expect(
    JSON.stringify(
      audits.filter(({ action }) => action.startsWith("signup_allowlist"))
    )
  ).not.toContain(EMAIL);
  expect(
    audits.find(
      ({ action, entityId }) => action === "setting.changed" && entityId === KEY
    )?.after
  ).toMatchObject({ value: "listed", signOffIssue: 439 });

  const [listed] = await admin.listSignupAllowlist();
  expect(listed?.email).toBe(EMAIL);
  await admin.removeSignupAllowlistEntry(listed!.id);
  expect(
    await h.db.transaction((tx) =>
      isSignupAllowed(tx, EMAIL, {
        ...eligibility(h),
        forAccountCreation: true,
      })
    )
  ).toBe(false);
  expect(await changeSetting(ctx, { key: KEY, value: "closed" })).toEqual({
    ok: true,
    changed: true,
  });
});

it("withholds blind indexes and other addresses from subject export", async () => {
  const h = await createHarness();
  const owner = await h.seed.member({ email: EMAIL });
  await h.signIn(owner);
  const admin = h.as(await h.signIn(await h.seed.superAdmin()));
  await admin.addSignupAllowlistEntry(EMAIL);
  await admin.addSignupAllowlistEntry(OTHER);
  const { document } = await collectSubjectData(h.deps, {
    scope: { userIds: [owner.id], profileIds: [] },
    subject: { kind: "user", id: owner.id },
    reference: "synthetic",
    generatedAt: h.clock.now(),
  });
  const entries = document.sections.signup_allowlist_entry;
  expect(entries).toHaveLength(1);
  expect(JSON.stringify(entries)).toContain(EMAIL);
  expect(JSON.stringify(entries)).not.toContain(OTHER);
  expect(entries?.[0]).not.toHaveProperty("email_hash");
});

it("expires invitations and refuses writes by an unprivileged visitor", async () => {
  const h = await createHarness();
  await expect(
    h.as(h.visitor()).addSignupAllowlistEntry(EMAIL)
  ).rejects.toMatchObject({ code: "forbidden" });
  const admin = h.as(await h.signIn(await h.seed.superAdmin()));
  await admin.changeSetting({ key: KEY, value: "listed" });
  await admin.addSignupAllowlistEntry(EMAIL);
  h.clock.advance({ days: 30 });
  expect(
    await isSignupAllowed(h.db, EMAIL, { ...eligibility(h), appEnv: "local" })
  ).toBe(false);
  await h.db.transaction(async (tx) => {
    const { candidates } = await EXPIRED_SIGNUP_ALLOWLIST.candidates(tx, {
      now: h.clock.now(),
      cutoff: h.clock.now(),
      after: null,
      limit: 10,
      cipher: h.deps.cipher,
      blindIndex: h.deps.blindIndex,
    });
    expect(candidates).toHaveLength(1);
    await EXPIRED_SIGNUP_ALLOWLIST.apply(
      tx,
      candidates.map(({ id }) => id),
      candidates
    );
  });
  expect(await h.db.select().from(signupAllowlistEntry)).toHaveLength(0);
});
