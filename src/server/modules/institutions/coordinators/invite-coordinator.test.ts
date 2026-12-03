import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { auditLog, institutionInvitation } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { INVITATION_TTL_MS } from "@/server/modules/institutions/domain/invitation";
import { createHarness, type Harness } from "@/test/harness";
import {
  INVITATION_LINK,
  makeCoordinator,
  seedInstitution,
} from "@/test/institutions";

const TEACHER = "t@school.test";
const TEACHER_PHONE = "+91 98765 43210";

async function invitationsOf(h: Harness, institutionId: string) {
  return h.db
    .select()
    .from(institutionInvitation)
    .where(eq(institutionInvitation.institutionId, institutionId));
}

describe("inviteCoordinator", () => {
  it("invites by email: a 7-day link reaches the address, with an audit row", async () => {
    const h = await createHarness();
    const { institution, admin } = await seedInstitution(h, {
      name: "Green Valley School",
    });
    const actor = await h.signIn(admin);

    const result = await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: TEACHER,
    });

    expect(result).toEqual({
      ok: true,
      invitationId: expect.any(String),
      expiresAt: new Date(h.clock.now().getTime() + INVITATION_TTL_MS),
    });
    await h.drain();
    const sent = h.email.sent.filter((email) => email.to === TEACHER);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toContain("Green Valley School");
    expect(sent[0]!.text).toContain(admin.name);
    expect(sent[0]!.text).toMatch(INVITATION_LINK);
    expect(sent[0]!.text).toContain("http://localhost:3000/invitations/");

    const audit = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "institution.coordinator_invited"));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorUserId: admin.id,
      actorRole: "institution_admin",
      entityType: "institution",
      entityId: institution.id,
      ip: expect.any(String),
    });
    // No personal data in the audit entry.
    expect(JSON.stringify(audit[0])).not.toContain(TEACHER);
  });

  it("stores neither the address nor the link's token readably", async () => {
    const h = await createHarness();
    const { institution, admin } = await seedInstitution(h);
    const actor = await h.signIn(admin);

    await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: TEACHER,
    });
    await h.drain();

    const token = INVITATION_LINK.exec(h.email.lastTo(TEACHER)!.text)![1]!;
    const rows = await h.db.$client.query(
      "select * from institution_invitation"
    );
    const raw = JSON.stringify(rows.rows);
    expect(raw).not.toContain(TEACHER);
    expect(raw).not.toContain(token);
    const outbox = await h.db.$client.query("select payload from outbox");
    expect(JSON.stringify(outbox.rows)).not.toContain(TEACHER);
    expect(JSON.stringify(outbox.rows)).not.toContain(token);
  });

  it.each([true, false])(
    "refuses phone invitations without effects when SMS enabled=%s",
    async (smsEnabled) => {
      const h = await createHarness();
      await h.settings.set("sms.enabled", smsEnabled);
      const { institution, admin } = await seedInstitution(h);
      const actor = await h.signIn(admin);
      const beforeAudit = await h.db.$count(auditLog);
      const sentEmails = h.email.sent.length;
      const sentTexts = h.sms.sent.length;
      const result = await h.as(actor).inviteCoordinator({
        institutionId: institution.id,
        identifier: TEACHER_PHONE,
      });
      expect(result).toEqual({
        ok: false,
        error: "invalid_input",
        fields: ["identifier"],
      });
      await h.drain();
      expect(await invitationsOf(h, institution.id)).toHaveLength(0);
      expect(await h.db.$count(auditLog)).toBe(beforeAudit);
      expect(h.sms.sent).toHaveLength(sentTexts);
      expect(h.email.sent).toHaveLength(sentEmails);
    }
  );

  it("does not deliver a queued legacy phone-channel invitation", async () => {
    const h = await createHarness();
    await h.settings.set("sms.enabled", true);
    const { institution, admin } = await seedInstitution(h);
    const actor = await h.signIn(admin);
    const queued = await h
      .as(actor)
      .inviteCoordinator({
        institutionId: institution.id,
        identifier: TEACHER,
      });
    if (!queued.ok) throw new Error("Could not queue fixture");
    await h.db
      .update(institutionInvitation)
      .set({ channel: "phone" })
      .where(eq(institutionInvitation.id, queued.invitationId));
    await h.drain();
    expect(h.email.lastTo(TEACHER)).toBeUndefined();
    expect(h.sms.sent).toEqual([]);
  });

  it.each(["pending_verification", "rejected", "suspended"] as const)(
    "refuses while the institution is %s: no row, no message",
    async (status) => {
      const h = await createHarness();
      const { institution, admin } = await seedInstitution(h, { status });
      const actor = await h.signIn(admin);
      const before = h.email.sent.length;

      const result = await h.as(actor).inviteCoordinator({
        institutionId: institution.id,
        identifier: TEACHER,
      });

      expect(result).toEqual({ ok: false, error: "institution_not_verified" });
      await h.drain();
      expect(h.email.sent.length).toBe(before);
      expect(await invitationsOf(h, institution.id)).toHaveLength(0);
    }
  );

  it("inviting the same person again withdraws the earlier invitation", async () => {
    const h = await createHarness();
    const { institution, admin } = await seedInstitution(h);
    const actor = await h.signIn(admin);

    const first = await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: TEACHER,
    });
    h.clock.advance({ minutes: 5 });
    const second = await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: " T@School.TEST ",
    });

    const rows = await invitationsOf(h, institution.id);
    const statusOf = new Map(rows.map((row) => [row.id, row.status]));
    expect(rows).toHaveLength(2);
    expect(statusOf.get(first.ok ? first.invitationId : "")).toBe("revoked");
    expect(statusOf.get(second.ok ? second.invitationId : "")).toBe("pending");
  });

  it("refuses an address that is not an email or an Indian mobile", async () => {
    const h = await createHarness();
    const { institution, admin } = await seedInstitution(h);
    const actor = await h.signIn(admin);

    for (const identifier of ["", "not an address", "12345", "a@b"]) {
      const result = await h
        .as(actor)
        .inviteCoordinator({ institutionId: institution.id, identifier });
      expect(result, identifier).toEqual({
        ok: false,
        error: "invalid_input",
        fields: ["identifier"],
      });
    }
    expect(await invitationsOf(h, institution.id)).toHaveLength(0);
  });

  it("refuses inviting someone who already coordinates there, or yourself", async () => {
    const h = await createHarness();
    const { institution, admin } = await seedInstitution(h);
    const teacher = await h.seed.member({ email: TEACHER });
    await makeCoordinator(h, teacher, institution.id);
    const actor = await h.signIn(admin);

    const existing = await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: TEACHER,
    });
    const self = await h.as(actor).inviteCoordinator({
      institutionId: institution.id,
      identifier: admin.email,
    });

    expect(existing).toEqual({ ok: false, error: "already_coordinator" });
    expect(self).toEqual({ ok: false, error: "cannot_invite_self" });
    expect(await invitationsOf(h, institution.id)).toHaveLength(0);
  });

  describe("authorization", () => {
    it("lets only the authorised person of that institution invite", async () => {
      const h = await createHarness();
      const { institution: x, admin } = await seedInstitution(h);
      const { admin: otherAdmin } = await seedInstitution(h);
      const coordinator = await h.seed.member();
      await makeCoordinator(h, coordinator, x.id);
      const member = await h.seed.member();
      const input = { institutionId: x.id, identifier: TEACHER };

      for (const refused of [coordinator, member, otherAdmin]) {
        const actor = await h.signIn(refused);
        await expect(
          h.as(actor).inviteCoordinator(input),
          refused.name
        ).rejects.toThrow(DomainError);
      }
      await expect(h.as(h.visitor()).inviteCoordinator(input)).rejects.toThrow(
        DomainError
      );
      expect(await invitationsOf(h, x.id)).toHaveLength(0);

      const allowed = await h
        .as(await h.signIn(admin))
        .inviteCoordinator(input);
      expect(allowed).toMatchObject({ ok: true });
    });
  });
});
