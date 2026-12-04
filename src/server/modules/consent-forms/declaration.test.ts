import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import {
  auditLog,
  institutionRegistration,
  paymentReviewCase,
  registration,
} from "@/server/db/schema";
import { appendConsentEvent } from "@/server/modules/consent/consents";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import { lockProfileSubject } from "@/server/modules/consent/repository";
import { publishNextVersion } from "@/server/modules/consent/testing";
import {
  openOrder,
  schoolWithStudents,
} from "@/server/modules/payments/testing";
import { createHarness } from "@/test/harness";

it("allows enrolment during a pause, refuses a stale declaration and confirms only after accepting the current version", async () => {
  const h = await createHarness();
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  const school = await schoolWithStudents(h, {
    declareParticipation: false,
    feePaise: 0n,
    students: 1,
  });
  const coordinator = h.as(school.coordinator.actor);
  const scope = {
    institutionId: school.institutionId,
    registrationId: school.registrationId,
  };
  const first = school.declarationDocumentId!;

  expect(await school.pay()).toEqual({
    ok: false,
    error: "school_consent_paused",
  });
  expect(
    await coordinator.declareParticipation({ ...scope, documentId: first })
  ).toEqual({
    ok: false,
    error: "unavailable",
  });
  expect(
    await h.db.select({ status: registration.status }).from(registration)
  ).toEqual([{ status: "enrolled" }]);

  await h.settings.set(SCHOOL_CHILD_ROUTE, true);
  // Historical timestamps do not prove which version was shown.
  await h.db
    .update(institutionRegistration)
    .set({ participationDeclaredAt: h.clock.now() })
    .where(eq(institutionRegistration.id, school.registrationId));
  expect(await school.pay()).toEqual({
    ok: false,
    error: "school_declaration_required",
  });

  const latest = await publishNextVersion(h, SCHOOL_DECLARATION_PURPOSE);
  expect(
    await coordinator.declareParticipation({ ...scope, documentId: first })
  ).toEqual({
    ok: false,
    error: "declaration_stale",
  });
  expect(
    await coordinator.declareParticipation({ ...scope, documentId: latest.id })
  ).toMatchObject({ ok: true });
  expect(await school.pay()).toEqual({
    ok: true,
    kind: "confirmed_free",
    confirmed: 1,
  });
  const evidence = await h.db
    .select({ after: auditLog.after })
    .from(auditLog)
    .where(eq(auditLog.action, "consent_form.participation_declared"));
  expect(evidence).toEqual([
    {
      after: {
        declaredAt: h.clock.now().toISOString(),
        documentId: latest.id,
        version: latest.version,
      },
    },
  ]);
});

it("preserves a captured payment for review when staff records a guardian withdrawal", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 1 });
  const { batchId, orderId } = await openOrder(school);
  const [student] = await h.db
    .select()
    .from(registration)
    .where(eq(registration.id, school.registrationIds[0]!));
  if (!student) throw new Error("Missing synthetic enrolment");
  const document = await publishNextVersion(h, "participation");
  const staff = await h.seed.superAdmin();
  const actor = await h.signIn(staff);
  await h.db.transaction(async (tx) => {
    await lockProfileSubject(tx, student.participantProfileId);
    await appendConsentEvent(
      tx,
      { db: tx, actor, clock: h.clock },
      { status: "never" },
      {
        subject: {
          type: "participant_profile",
          id: student.participantProfileId,
        },
        giverUserId: staff.id,
        purpose: "participation",
        action: "withdrawn",
        documentId: document.id,
        method: "staff_recorded",
        competitionId: student.competitionId,
        actorRole: "super_admin",
      }
    );
  });

  const captured = h.gateway.capture(orderId);
  expect(
    await h.as(school.coordinator.actor).confirmCheckout({
      institutionId: school.institutionId,
      batchId,
      ...captured,
    })
  ).toEqual({ ok: true, outcome: "needs_review" });
  expect(
    await h.db.select({ status: registration.status }).from(registration)
  ).toEqual([{ status: "enrolled" }]);
  expect(
    await h.db
      .select({ reason: paymentReviewCase.reason })
      .from(paymentReviewCase)
  ).toEqual([{ reason: "participation_consent_required" }]);
});
