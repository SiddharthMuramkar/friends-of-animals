import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { guardian, guardianLink } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import {
  isSignedInPage,
  isSignedInPath,
  myRegistrationReceiptPath,
} from "@/lib/app-routes";
import {
  consentCompetition,
  guardianWithChild,
} from "@/server/modules/consent/testing";
import { storedGuardianDetails } from "@/server/modules/guardians/guardian-record";
import {
  openOrder as openSchoolOrder,
  schoolWithStudents,
  signInStaff,
  uploadProof,
} from "@/server/modules/payments/testing";
import { createHarness, type Harness } from "@/test/harness";

import {
  adultForm,
  INDIVIDUAL_FEE,
  openToIndividuals,
  signInMember,
} from "./testing";

const REGISTRATION_NUMBER = /^[A-Z]{3,6}\d{2}-R-[0-9A-HJKMNP-TV-Z]{6}$/;

async function paidAdultRegistration(h: Harness, fee: bigint = INDIVIDUAL_FEE) {
  const competition = await openToIndividuals(h, {
    fee,
    code: "RCPT27",
    name: "Wings in the Park",
  });
  const adult = await signInMember(h, { name: "Ravi Kumar" });
  const registered = await h
    .as(adult.actor)
    .registerAsIndividual(adultForm(competition, { fullName: "Ravi Kumar" }));
  if (!registered.ok) throw new Error(JSON.stringify(registered));
  const started = await h
    .as(adult.actor)
    .payForMyRegistration({ registrationId: registered.registrationId });
  if (!started.ok || started.kind !== "checkout") {
    throw new Error(JSON.stringify(started));
  }
  const captured = h.gateway.capture(started.checkout.orderId);
  const confirmed = await h.as(adult.actor).confirmMyPayment({
    registrationId: registered.registrationId,
    ...captured,
  });
  if (!confirmed.ok || confirmed.outcome !== "captured") {
    throw new Error(JSON.stringify(confirmed));
  }
  return {
    adult,
    competition,
    registrationId: registered.registrationId,
    participantCode: registered.participantCode,
    batchId: started.batchId,
    paymentId: captured.paymentId,
  };
}

async function childRegistrationWithConsent(
  h: Harness,
  {
    fee = INDIVIDUAL_FEE,
    linkTeen = false,
  }: { fee?: bigint; linkTeen?: boolean } = {}
) {
  const competition = await consentCompetition(h, {
    fee,
    code: "CHLD27",
    name: "River Friends",
  });
  const teenAccount = linkTeen
    ? await h.seed.member({ name: "Aanya Nair" })
    : null;
  const family = await guardianWithChild(h, competition, {
    fullName: "Aanya Nair",
    age: 15,
    ...(teenAccount ? { loginUserId: teenAccount.id } : {}),
  });
  const consentDoc = competition.guardianDocuments.participation;
  if (!consentDoc) throw new Error("No participation document");
  await h.as(family.actor).giveChildConsent({
    childId: family.childId,
    competitionId: competition.id,
    purpose: "participation",
    documentId: consentDoc,
  });
  const teenActor = teenAccount ? await h.signIn(teenAccount) : null;
  return { ...family, competition, teenAccount, teenActor };
}

describe("getMyPaymentReceipt", () => {
  it("returns accurate payment details, amounts and IDs for a paid individual registration", async () => {
    const h = await createHarness();
    const {
      adult,
      competition,
      registrationId,
      participantCode,
      batchId,
      paymentId,
    } = await paidAdultRegistration(h);

    const result = await h
      .as(adult.actor)
      .getMyPaymentReceipt({ registrationId });

    expect(result).toEqual({
      ok: true,
      receipt: {
        kind: "paid",
        registrationId,
        whose: "mine",
        participantName: "Ravi Kumar",
        participantCode,
        registrationNumber: expect.stringMatching(REGISTRATION_NUMBER),
        status: "confirmed",
        competition: {
          code: competition.code,
          name: "Wings in the Park",
          slug: competition.slug,
        },
        registeredAt: h.clock.now(),
        batchId,
        batchStatus: "captured",
        amount: { amountMinor: INDIVIDUAL_FEE, currency: "INR" },
        gateway: "fake",
        captureMethod: "gateway",
        gatewayPaymentId: paymentId,
        offlineReference: null,
        offlineMethod: null,
        capturedAt: h.clock.now(),
      },
    });
    expect(await h.as(adult.actor).listMyRegistrations()).toEqual([
      expect.objectContaining({
        registrationId,
        hasPaymentReceipt: true,
      }),
    ]);
  });

  it("includes offline payment reference and method when finance recorded an offline payment", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      fee: INDIVIDUAL_FEE,
      code: "OFFL27",
      name: "Forest Voices",
    });
    const adult = await signInMember(h, { name: "Meera Sen" });
    const registered = await h
      .as(adult.actor)
      .registerAsIndividual(adultForm(competition, { fullName: "Meera Sen" }));
    if (!registered.ok) throw new Error(JSON.stringify(registered));
    const started = await h
      .as(adult.actor)
      .payForMyRegistration({ registrationId: registered.registrationId });
    if (!started.ok || started.kind !== "checkout") {
      throw new Error(JSON.stringify(started));
    }
    const finance = await signInStaff(h, "finance");
    const proofFileId = await uploadProof(h, finance.actor, started.batchId);
    const offline = await h.as(finance.actor).recordOfflinePayment({
      batchId: started.batchId,
      method: "bank_transfer",
      reference: "AXIS202701145555",
      amount: "250",
      receivedOn: "2027-01-15",
      proofFileId,
    });
    expect(offline).toMatchObject({ ok: true });

    const result = await h
      .as(adult.actor)
      .getMyPaymentReceipt({ registrationId: registered.registrationId });

    expect(result).toEqual({
      ok: true,
      receipt: expect.objectContaining({
        kind: "paid",
        registrationId: registered.registrationId,
        batchId: started.batchId,
        amount: { amountMinor: INDIVIDUAL_FEE, currency: "INR" },
        captureMethod: "offline",
        gatewayPaymentId: null,
        offlineMethod: "bank_transfer",
        offlineReference: "AXIS202701145555",
        capturedAt: h.clock.now(),
      }),
    });
  });

  it("clearly reports there was no fee (0 amount / free state) for a confirmed free registration", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      fee: 0n,
      code: "FREE27",
      name: "A Bowl of Water",
    });
    const adult = await signInMember(h, { name: "Asha Rao" });
    const registered = await h
      .as(adult.actor)
      .registerAsIndividual(adultForm(competition, { fullName: "Asha Rao" }));
    if (!registered.ok) throw new Error(JSON.stringify(registered));

    // Before confirming, there is no receipt yet.
    expect(
      await h
        .as(adult.actor)
        .getMyPaymentReceipt({ registrationId: registered.registrationId })
    ).toEqual({ ok: false, error: "not_found" });
    expect(await h.as(adult.actor).listMyRegistrations()).toEqual([
      expect.objectContaining({
        registrationId: registered.registrationId,
        hasPaymentReceipt: false,
      }),
    ]);

    const confirmed = await h
      .as(adult.actor)
      .payForMyRegistration({ registrationId: registered.registrationId });
    if (!confirmed.ok || confirmed.kind !== "confirmed_free") {
      throw new Error(JSON.stringify(confirmed));
    }

    const result = await h
      .as(adult.actor)
      .getMyPaymentReceipt({ registrationId: registered.registrationId });

    expect(result).toEqual({
      ok: true,
      receipt: {
        kind: "free",
        registrationId: registered.registrationId,
        whose: "mine",
        participantName: "Asha Rao",
        participantCode: registered.participantCode,
        registrationNumber: confirmed.registrationNumber,
        status: "confirmed",
        competition: {
          code: competition.code,
          name: "A Bowl of Water",
          slug: competition.slug,
        },
        registeredAt: h.clock.now(),
        amount: { amountMinor: 0n, currency: "INR" },
        confirmedAt: h.clock.now(),
      },
    });
    expect(await h.as(adult.actor).listMyRegistrations()).toEqual([
      expect.objectContaining({
        registrationId: registered.registrationId,
        hasPaymentReceipt: true,
      }),
    ]);
  });

  describe("permissions", () => {
    it("allows the paying verified guardian and the linked teen participant, and refuses unrelated users and visitors", async () => {
      const h = await createHarness();
      const family = await childRegistrationWithConsent(h, { linkTeen: true });
      const started = await h
        .as(family.actor)
        .payForMyRegistration({ registrationId: family.registrationId });
      if (!started.ok || started.kind !== "checkout") {
        throw new Error(JSON.stringify(started));
      }
      const captured = h.gateway.capture(started.checkout.orderId);
      await h.as(family.actor).confirmMyPayment({
        registrationId: family.registrationId,
        ...captured,
      });

      // Verified guardian (payer) can view.
      expect(
        await h
          .as(family.actor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({
        ok: true,
        receipt: {
          kind: "paid",
          whose: "child",
          participantName: "Aanya Nair",
          amount: { amountMinor: INDIVIDUAL_FEE, currency: "INR" },
          gatewayPaymentId: captured.paymentId,
        },
      });

      // Linked teen (participant) can view.
      expect(
        await h
          .as(family.teenActor!)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({
        ok: true,
        receipt: {
          kind: "paid",
          whose: "mine",
          participantName: "Aanya Nair",
          amount: { amountMinor: INDIVIDUAL_FEE, currency: "INR" },
          gatewayPaymentId: captured.paymentId,
        },
      });

      // Unrelated signed-in user is refused the same way as a nonexistent registration.
      const stranger = await signInMember(h, { name: "Stranger User" });
      expect(
        await h
          .as(stranger.actor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toEqual({ ok: false, error: "not_found" });
      expect(
        await h.as(stranger.actor).getMyPaymentReceipt({
          registrationId: "01938a00-0000-7000-8000-00000000dead",
        })
      ).toEqual({ ok: false, error: "not_found" });

      // Anonymous visitor is refused with forbidden.
      await expect(
        h
          .as(h.visitor())
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).rejects.toThrow(DomainError);
    });

    it("allows a second verified guardian, and still allows the payer even if their guardian link is later revoked, while refusing an unverified or revoked non-payer guardian", async () => {
      const h = await createHarness();
      const family = await childRegistrationWithConsent(h, { linkTeen: false });
      const started = await h
        .as(family.actor)
        .payForMyRegistration({ registrationId: family.registrationId });
      if (!started.ok || started.kind !== "checkout") {
        throw new Error(JSON.stringify(started));
      }
      const captured = h.gateway.capture(started.checkout.orderId);
      await h.as(family.actor).confirmMyPayment({
        registrationId: family.registrationId,
        ...captured,
      });

      // Add a second verified guardian to the same child.
      const secondAccount = await h.seed.member({ name: "Second Guardian" });
      const [secondGuardian] = await h.db
        .insert(guardian)
        .values({
          id: "01938a00-0000-7000-8000-00000000a101",
          userId: secondAccount.id,
          ...storedGuardianDetails(h.deps, {
            fullName: "Second Guardian",
            phone: null,
          }),
          adultDeclaredAt: h.clock.now(),
          verifiedAt: h.clock.now(),
          verificationMethod: "email_otp",
          createdAt: h.clock.now(),
          updatedAt: h.clock.now(),
        })
        .returning({ id: guardian.id });
      await h.db.insert(guardianLink).values({
        id: "01938a00-0000-7000-8000-00000000a102",
        guardianId: secondGuardian!.id,
        participantProfileId: family.childId,
        relationship: "parent",
        createdAt: h.clock.now(),
      });
      const secondActor = await h.signIn(secondAccount);
      expect(
        await h
          .as(secondActor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({ ok: true, receipt: { kind: "paid", whose: "child" } });

      // Add an UNVERIFIED guardian linked to the same child -> MUST be refused!
      const unverifiedAccount = await h.seed.member({
        name: "Unverified Guardian",
      });
      const [unverifiedGuardian] = await h.db
        .insert(guardian)
        .values({
          id: "01938a00-0000-7000-8000-00000000a103",
          userId: unverifiedAccount.id,
          ...storedGuardianDetails(h.deps, {
            fullName: "Unverified Guardian",
            phone: null,
          }),
          adultDeclaredAt: h.clock.now(),
          verifiedAt: null,
          createdAt: h.clock.now(),
          updatedAt: h.clock.now(),
        })
        .returning({ id: guardian.id });
      await h.db.insert(guardianLink).values({
        id: "01938a00-0000-7000-8000-00000000a104",
        guardianId: unverifiedGuardian!.id,
        participantProfileId: family.childId,
        relationship: "legal_guardian",
        createdAt: h.clock.now(),
      });
      const unverifiedActor = await h.signIn(unverifiedAccount);
      expect(
        await h
          .as(unverifiedActor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toEqual({ ok: false, error: "not_found" });

      // Revoke BOTH links: the second guardian (non-payer) is refused,
      // while the original payer can still view their payment receipt!
      await h.db
        .update(guardianLink)
        .set({ revokedAt: h.clock.now() })
        .where(eq(guardianLink.participantProfileId, family.childId));

      expect(
        await h
          .as(secondActor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toEqual({ ok: false, error: "not_found" });
      expect(
        await h
          .as(family.actor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({
        ok: true,
        receipt: { kind: "paid", gatewayPaymentId: captured.paymentId },
      });
    });

    it("allows both verified guardian and linked teen to view a free child registration receipt", async () => {
      const h = await createHarness();
      const family = await childRegistrationWithConsent(h, {
        fee: 0n,
        linkTeen: true,
      });
      const confirmed = await h
        .as(family.actor)
        .payForMyRegistration({ registrationId: family.registrationId });
      expect(confirmed).toMatchObject({ ok: true, kind: "confirmed_free" });

      expect(
        await h
          .as(family.actor)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({
        ok: true,
        receipt: {
          kind: "free",
          whose: "child",
          amount: { amountMinor: 0n, currency: "INR" },
        },
      });
      expect(
        await h
          .as(family.teenActor!)
          .getMyPaymentReceipt({ registrationId: family.registrationId })
      ).toMatchObject({
        ok: true,
        receipt: {
          kind: "free",
          whose: "mine",
          amount: { amountMinor: 0n, currency: "INR" },
        },
      });
    });

    it("refuses a school student's registration and unpaid registrations", async () => {
      const h = await createHarness();
      const school = await schoolWithStudents(h, { students: 1 });
      const { batchId, orderId } = await openSchoolOrder(school);
      const returned = h.gateway.capture(orderId);
      await h.as(school.coordinator.actor).confirmCheckout({
        institutionId: school.institutionId,
        batchId,
        ...returned,
      });

      expect(
        await h.as(school.coordinator.actor).getMyPaymentReceipt({
          registrationId: school.registrationIds[0]!,
        })
      ).toEqual({ ok: false, error: "not_found" });

      // Unpaid individual registration has no receipt yet.
      const competition = await openToIndividuals(h, { code: "UNPD27" });
      const adult = await signInMember(h, { name: "Unpaid Adult" });
      const reg = await h
        .as(adult.actor)
        .registerAsIndividual(
          adultForm(competition, { fullName: "Unpaid Adult" })
        );
      if (!reg.ok) throw new Error(JSON.stringify(reg));
      expect(
        await h
          .as(adult.actor)
          .getMyPaymentReceipt({ registrationId: reg.registrationId })
      ).toEqual({ ok: false, error: "not_found" });
    });

    it("rejects malformed registration ids", async () => {
      const h = await createHarness();
      const member = await signInMember(h);

      expect(
        await h
          .as(member.actor)
          .getMyPaymentReceipt({ registrationId: "not-a-uuid" })
      ).toMatchObject({ ok: false, error: "invalid_input" });
    });
  });

  it("registers the solo receipt route in the signed-in tree", () => {
    const path = myRegistrationReceiptPath(
      "01938a00-0000-7000-8000-000000009001"
    );
    expect(path).toBe(
      "/participant/registrations/01938a00-0000-7000-8000-000000009001/receipt"
    );
    expect(isSignedInPage(path)).toBe(true);
    expect(isSignedInPath(path)).toBe(true);
  });
});
