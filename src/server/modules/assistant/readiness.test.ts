import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import type { Actor } from "@/server/actor";
import { assistantChat } from "@/server/db/schema";
import { runNightly } from "@/server/outbox/nightly";
import { staffActor, userIdOf } from "@/server/modules/volunteers/testing";
import { createHarness, type Harness } from "@/test/harness";

import { ask } from "./testing";

const ACCESS = "assistant.access";

/** Publishes `key` as FOA does: a writer's draft, counsel, a super admin. */
async function publish(
  h: Harness,
  superAdmin: Actor,
  key: "legal_privacy" | "legal_terms",
  sectionId: string
) {
  const writer = h.as(await staffActor(h, "content_manager"));
  const publisher = h.as(superAdmin);
  const words = `Our notice about ${sectionId}.`;
  const saved = await writer.saveDraft({
    key,
    body: {
      short: [[words]],
      sections: [{ id: sectionId, title: "Notice", blocks: [{ p: [words] }] }],
    },
  });
  if (!saved.ok) throw new Error(`Could not save ${key}`);
  const page = key === "legal_privacy" ? "privacy" : "terms";
  const draft = (await publisher.listLegalReviews()).find(
    (review) => review.page === page
  )?.draft;
  if (!draft) throw new Error(`No draft of ${key}`);
  await publisher.recordLegalReview({
    page,
    versionRef: draft.text.ref,
    reference: "Synthetic counsel approval",
  });
  const { revisionId } = saved;
  const asked = await publisher.publishRevision({ revisionId });
  if (asked.ok || asked.error !== "confirmation_required") {
    throw new Error("Expected a confirmation");
  }
  const published = await publisher.publishRevision({
    revisionId,
    confirmVersion: asked.version,
  });
  if (!published.ok) throw new Error(`Could not publish ${key}`);
}

async function publishContact(h: Harness, email: string) {
  const writer = h.as(await staffActor(h, "content_manager"));
  const saved = await writer.saveDraft({
    key: "site_facts",
    body: {
      email,
      phone: "",
      address: "",
      socials: [],
      grievanceOfficer: { name: "", email: "" },
    },
  });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const done = await writer.publishRevision({ revisionId: saved.revisionId });
  if (!done.ok) throw new Error(JSON.stringify(done));
}

describe("opening the helper to everyone in production", () => {
  it("waits for a sign-off, the terms, a privacy section about it and a contact, and closes again when one goes", async () => {
    const h = await createHarness({ appEnv: "production" });
    const superAdmin = await h.signIn(await h.seed.superAdmin());
    const admin = h.as(superAdmin);
    const member = await h.signIn(await h.seed.member());
    const open = (signOffIssue?: number) =>
      admin.changeSetting({
        key: ACCESS,
        value: "everyone",
        ...(signOffIssue ? { signOffIssue } : {}),
      });
    const refused = (reason: string) => ({
      ok: false,
      error: "not_ready",
      reason,
    });

    expect(await open()).toEqual(refused("assistant_sign_off_required"));
    expect(await open(601)).toEqual(refused("assistant_documents_unpublished"));
    await publish(h, superAdmin, "legal_terms", "notice");
    await publish(h, superAdmin, "legal_privacy", "notice");
    expect(await open(601)).toEqual(
      refused("assistant_privacy_section_missing")
    );
    h.clock.advance({ minutes: 1 });
    await publish(h, superAdmin, "legal_privacy", "helper");
    expect(await open(601)).toEqual(refused("assistant_contact_missing"));
    await publishContact(h, "hello@foa.example.test");
    expect(await open(601)).toMatchObject({ ok: true, changed: true });
    expect((await ask(h, member, "Hello")).outcome).toBe("answered");
    expect(await h.as(h.visitor()).assistantAccess()).toBe("everyone");

    h.clock.advance({ minutes: 1 });
    await publishContact(h, "");
    expect(await h.as(h.visitor()).assistantAccess()).toBe("staff");
    expect(
      await h.as(member).askHelper({ message: "Hello", path: "/" })
    ).toEqual({ ok: false, error: "closed" });
    expect((await ask(h, superAdmin, "Hello")).outcome).toBe("answered");
  }, 30_000);

  it("lets staff try it first, and nobody else", async () => {
    const h = await createHarness({ appEnv: "production" });
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));
    expect(
      await admin.changeSetting({ key: ACCESS, value: "staff" })
    ).toMatchObject({ ok: true, changed: true });

    for (const role of ["finance", "content_manager"] as const) {
      const actor = await staffActor(h, role);
      expect((await ask(h, actor, "Hello")).outcome, role).toBe("answered");
    }
    const judge = await staffActor(h, "judge");
    for (const actor of [judge, await h.signIn(await h.seed.member())]) {
      for (const refusal of [
        await h.as(actor).canAskHelper(),
        await h.as(actor).askHelper({ message: "Hello", path: "/" }),
        await h.as(actor).answerAtOnce({ topic: "dates" }),
        await h.as(actor).myHelperChat(),
        await h.as(actor).rateHelperAnswer({ helpful: true }),
      ]) {
        expect(refusal).toEqual({ ok: false, error: "closed" });
      }
    }
    await expect(
      h.as(h.visitor()).askHelper({ message: "Hello", path: "/" })
    ).rejects.toThrow();
  });
});

describe("before the migration has run", () => {
  async function siteWithoutTables() {
    const h = await createHarness();
    for (const table of [
      "assistant_chat",
      "assistant_usage",
      "assistant_topic_day",
    ]) {
      await h.db.execute(sql.raw(`drop table ${table} cascade`));
    }
    return h;
  }

  it("touches no table of its own while it is off", async () => {
    const h = await siteWithoutTables();
    const member = h.as(await h.signIn(await h.seed.member()));
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));

    expect(await member.assistantAccess()).toBe("off");
    const closed = { ok: false, error: "closed" };
    expect(await member.canAskHelper()).toEqual(closed);
    expect(await member.askHelper({ message: "Hello", path: "/" })).toEqual(
      closed
    );
    expect(await member.answerAtOnce({ topic: "dates" })).toEqual(closed);
    expect(await member.myHelperChat()).toEqual(closed);
    expect(await member.forgetHelperChat()).toEqual(closed);
    expect(await member.stopHelperAnswer()).toEqual(closed);
    expect(await member.rateHelperAnswer({ helpful: true })).toEqual(closed);
    await member.signOutEverywhere();
    expect(
      await admin.changeSetting({ key: "clubs.enabled", value: true })
    ).toMatchObject({ ok: true });
    await runNightly(h.deps, h.clock.now().toISOString(), async () => {});
    await h.drain();
    expect(h.errors.reported).toEqual([]);
  });

  it("can't be turned on, not even for staff", async () => {
    const h = await siteWithoutTables();
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));
    for (const value of ["staff", "everyone"]) {
      expect(await admin.changeSetting({ key: ACCESS, value })).toEqual({
        ok: false,
        error: "not_ready",
        reason: "assistant_tables_missing",
      });
    }
  });

  it("calls no model when the database fails", async () => {
    const h = await siteWithoutTables();
    await h.settings.set(ACCESS, "everyone");
    const member = await h.signIn(await h.seed.member());

    await expect(
      h.as(member).askHelper({ message: "Hello", path: "/" })
    ).rejects.toThrow();
    expect(h.assistantModel.runs).toEqual([]);
  });

  it("still signs people out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const h = await siteWithoutTables();
    await h.settings.set(ACCESS, "everyone");
    const member = await h.signIn(await h.seed.member());
    await h.as(member).signOutEverywhere();
    expect((await h.currentActor()).kind).toBe("visitor");
  });
});

describe("the nightly job", () => {
  it("deletes old conversations though no retention rule is switched on", async () => {
    const h = await createHarness();
    await h.settings.set(ACCESS, "everyone");
    expect(await h.settings.get("retention.enforce")).toBe(false);
    const [old, fresh] = [
      await h.signIn(await h.seed.member()),
      await h.signIn(await h.seed.member()),
    ];
    await ask(h, old, "Old");
    h.clock.advance({ minutes: 29 });
    await ask(h, fresh, "Fresh");
    h.clock.advance({ minutes: 2 });

    await runNightly(h.deps, h.clock.now().toISOString(), async () => {});
    await h.drain();

    expect(
      await h.db.select({ userId: assistantChat.userId }).from(assistantChat)
    ).toEqual([{ userId: userIdOf(fresh) }]);
  });
});
