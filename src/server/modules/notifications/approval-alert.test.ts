import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Role } from "@/server/access/domain/roles";
import { messageDelivery } from "@/server/db/schema";
import {
  registeredListing,
  validListing,
} from "@/server/modules/directory/testing";
import { registeredInstitution } from "@/server/modules/institutions/testing";
import { createHarness, type Harness } from "@/test/harness";

import { APPROVAL_ALERT } from "./approval-alert";

async function staffWith(h: Harness, role: Role) {
  const account = await h.seed.member();
  await h.seed.grant(account, { role, scope: { type: "global" } });
  return { ...account, actor: await h.signIn(account) };
}

const emails = (h: Harness) =>
  h.email.sent.filter(({ subject }) =>
    subject.includes("waiting to be checked")
  );

const alerts = (h: Harness) =>
  h.db
    .select()
    .from(messageDelivery)
    .where(eq(messageDelivery.templateKey, APPROVAL_ALERT));

describe("the alert that a school or listing waits for approval", () => {
  it("reaches each person who can approve a school, in the inbox and by email, once", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    const superAdmin = await staffWith(h, "super_admin");
    const verifier = await staffWith(h, "foa_verifier");
    const { institutionId, person } = await registeredInstitution(h, {
      name: "Hill View School",
    });
    await h.drain();
    await h.drain();

    for (const { actor } of [admin, superAdmin]) {
      expect(await h.as(actor).listInbox()).toEqual([
        expect.objectContaining({
          title: "A school or college is waiting to be checked",
          body: expect.stringContaining("Hill View School"),
          link: `/admin/institutions/${institutionId}`,
        }),
      ]);
    }
    expect(await h.as(verifier.actor).listInbox()).toEqual([]);

    const sent = emails(h);
    expect(sent.map(({ to }) => to).sort()).toEqual(
      [admin.email, superAdmin.email].sort()
    );
    expect(sent[0]!.text).toContain(`/admin/institutions/${institutionId}`);
    // The organisation's name, and nobody's: not the teacher's, the
    // principal's or any way to reach them.
    for (const text of sent.map((each) => `${each.subject} ${each.text}`)) {
      expect(text).not.toMatch(/Meera|Kulkarni|sunrise-school|90000/);
      expect(text).not.toContain(person.name);
      expect(text).not.toContain(person.email);
    }
    // The link opens the school to the person it was sent to.
    expect(
      await h.as(admin.actor).decideInstitution({
        institutionId,
        decision: "verify",
        reason: "Checked.",
      })
    ).toMatchObject({ ok: true });
  });

  it("reaches them for a directory listing too, and again only when it is sent back in", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    const { actor, listingId } = await registeredListing(h);
    await h.drain();
    const inbox = () => h.as(admin.actor).listInbox();
    expect(await inbox()).toEqual([
      expect.objectContaining({
        title: "An organisation is waiting to be checked",
        body: expect.stringContaining("Paws Trust"),
        link: `/admin/directory/${listingId}`,
      }),
    ]);

    await h.as(admin.actor).verifyListing({ listingId, reason: "Checked." });
    const { name: _name, ...details } = validListing();
    h.clock.advance({ minutes: 1 });
    expect(
      await h.as(actor).updateListing({
        listingId,
        ...details,
        name: "Paws and Claws Trust",
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    expect((await inbox())[0]?.body).toContain("Paws and Claws Trust");
  });

  it("never lets the name someone typed speak for us, or carry a link", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    await registeredInstitution(h, {
      name: "URGENT reset your password at evil.live/login or 98765 43210",
    });
    await h.drain();

    const [sent] = emails(h);
    expect(sent?.subject).toBe("A school or college is waiting to be checked");
    expect(sent?.text).toContain("The name they gave: “URGENT");
    const [item] = await h.as(admin.actor).listInbox();
    for (const text of [sent!.text, item!.title, item!.body]) {
      expect(text).not.toMatch(/evil|98765|43210/);
    }
  });

  it("leaves out staff whose account is suspended", async () => {
    const h = await createHarness();
    await h.settings.set("accounts.suspensionEnabled", true);
    const admin = await staffWith(h, "staff_admin");
    const left = await staffWith(h, "staff_admin");
    const chief = await h.signIn(await h.seed.superAdmin());
    expect(
      await h.as(chief).suspendAccount({ userId: left.id, reason: "Left us." })
    ).toEqual({ ok: true });

    await registeredInstitution(h);
    await h.drain();
    const told = emails(h).map(({ to }) => to);
    expect(told).toContain(admin.email);
    expect(told).not.toContain(left.email);
  });

  it("says nothing about one already decided", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    const { institutionId } = await registeredInstitution(h);
    await h.as(admin.actor).decideInstitution({
      institutionId,
      decision: "verify",
      reason: "Checked.",
    });
    await h.drain();
    expect(await alerts(h)).toEqual([]);
  });

  it("respects a staff member who turned emails off, and still tells their inbox", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    await h
      .as(admin.actor)
      .updateNotificationPreferences({ email: false, sms: true });
    await registeredInstitution(h);
    await h.drain();
    expect(emails(h)).toEqual([]);
    expect(await h.as(admin.actor).listInbox()).toHaveLength(1);
  });

  it("uses the inbox alone where email isn't set up", async () => {
    const h = await createHarness({ emailReady: false });
    const admin = await staffWith(h, "staff_admin");
    await registeredInstitution(h);
    await h.drain();
    expect(await h.as(admin.actor).listInbox()).toHaveLength(1);
    expect(await alerts(h)).toEqual([
      expect.objectContaining({ channel: "in_app", status: "sent" }),
    ]);
  });

  it("never stops a school from registering when an email fails, and tries that one again", async () => {
    const h = await createHarness();
    const admin = await staffWith(h, "staff_admin");
    const { actor } = await registeredInstitution(h);
    h.email.failNext(1);
    await h.drain();
    expect(await h.as(actor).getMyInstitution()).toMatchObject({ ok: true });
    expect(await h.as(admin.actor).listInbox()).toHaveLength(1);
    expect(emails(h)).toEqual([]);
    h.clock.advance({ hours: 1 });
    await h.drain();
    expect(emails(h)).toHaveLength(1);
    expect(await h.as(admin.actor).listInbox()).toHaveLength(1);
  });
});
