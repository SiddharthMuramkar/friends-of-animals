import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { APP_ROUTES, guardianChildConsentsPath } from "@/lib/app-routes";
import { MESSAGES_CONSENT_DRAFT } from "@/content/legal/messages-consent";
import { consentEvent, participantProfile } from "@/server/db/schema";
import { parseConsentDocumentBody } from "@/server/modules/consent/domain/document-body";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import { PROFILE_PURPOSE } from "@/server/modules/registration/student-profile";
import { createHarness, type Harness } from "@/test/harness";

import {
  adultForm,
  openToIndividuals,
  participantRows,
  signInMember,
} from "./testing";

const ALL_AGES = [
  { label: "6–12", minAge: 6, maxAge: 12 },
  { label: "13–17", minAge: 13, maxAge: 17 },
  { label: "Adults", minAge: 18, maxAge: 99 },
];

async function publishCommunicationDocument(
  h: Harness,
  purpose: "messages" | "communications"
) {
  const { title, ...body } = MESSAGES_CONSENT_DRAFT;
  const parsed = parseConsentDocumentBody(body);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return h.db.transaction((tx) =>
    insertConsentDocumentVersion(
      tx,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose,
        title:
          purpose === "messages"
            ? title
            : "Consent to messages about the child",
        body: parsed.body,
        legalRevisionId: null,
      }
    )
  );
}

describe("solo registration D20 fixes", () => {
  describe("optional communication consent", () => {
    it("offers the current messages document as optional for adults, and skips it when unpublished", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const member = await signInMember(h);

      const withoutDoc = await h
        .as(member.actor)
        .individualRegistrationForm({ competitionSlug: competition.slug });
      expect(
        withoutDoc?.documents.some((doc) => doc.purpose === "messages")
      ).toBe(false);

      const messagesDoc = await publishCommunicationDocument(h, "messages");

      const withDoc = await h
        .as(member.actor)
        .individualRegistrationForm({ competitionSlug: competition.slug });
      expect(withDoc?.documents).toContainEqual({
        documentId: messagesDoc.id,
        purpose: "messages",
        title: MESSAGES_CONSENT_DRAFT.title,
        version: 1,
        href: APP_ROUTES.accountConsents,
        required: false,
      });
    });

    it("records adult messages consent only when ticked and never blocks registration when unticked", async () => {
      const h = await createHarness();
      const first = await openToIndividuals(h);
      const second = await openToIndividuals(h);
      const messagesDoc = await publishCommunicationDocument(h, "messages");
      const asha = await signInMember(h, { name: "Asha Rao" });

      // Unticked: registration succeeds and records NO messages consent event.
      const unticked = await h
        .as(asha.actor)
        .registerAsIndividual(adultForm(first));
      expect(unticked).toMatchObject({ ok: true, status: "pending_payment" });
      expect(
        await h.db
          .select()
          .from(consentEvent)
          .where(
            and(
              eq(consentEvent.subjectId, asha.userId),
              eq(consentEvent.purpose, "messages")
            )
          )
      ).toEqual([]);
      const before = await h.as(asha.actor).myConsents();
      expect(before.find((c) => c.purpose === "messages")?.state.status).toBe(
        "never"
      );

      // Ticked: registration succeeds and records messages consent on the user subject.
      const ticked = await h.as(asha.actor).registerAsIndividual(
        adultForm(second, {
          consents: [...second.documents, messagesDoc.id],
        })
      );
      expect(ticked).toMatchObject({ ok: true, status: "pending_payment" });
      const events = await h.db
        .select()
        .from(consentEvent)
        .where(
          and(
            eq(consentEvent.subjectId, asha.userId),
            eq(consentEvent.purpose, "messages")
          )
        );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        subjectType: "user",
        subjectId: asha.userId,
        giverUserId: asha.userId,
        purpose: "messages",
        documentId: messagesDoc.id,
        action: "given",
        method: "web_form",
        competitionId: null,
      });
      const after = await h.as(asha.actor).myConsents();
      expect(after.find((c) => c.purpose === "messages")?.state).toMatchObject({
        status: "given",
        documentId: messagesDoc.id,
      });

      // Re-ticking the same version on another competition does not duplicate.
      const third = await openToIndividuals(h);
      expect(
        await h.as(asha.actor).registerAsIndividual(
          adultForm(third, {
            consents: [...third.documents, messagesDoc.id],
          })
        )
      ).toMatchObject({ ok: true });
      expect(
        await h.db
          .select()
          .from(consentEvent)
          .where(
            and(
              eq(consentEvent.subjectId, asha.userId),
              eq(consentEvent.purpose, "messages")
            )
          )
      ).toHaveLength(1);

      // Withdrawing then re-ticking records a new given event.
      await h.as(asha.actor).withdrawConsent({ purpose: "messages" });
      const fourth = await openToIndividuals(h);
      expect(
        await h.as(asha.actor).registerAsIndividual(
          adultForm(fourth, {
            consents: [...fourth.documents, messagesDoc.id],
          })
        )
      ).toMatchObject({ ok: true });
      const afterWithdraw = await h.as(asha.actor).myConsents();
      expect(
        afterWithdraw.find((c) => c.purpose === "messages")?.state
      ).toMatchObject({ status: "given", documentId: messagesDoc.id });
    });

    it("skips recording outdated messages consent without blocking registration", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const v1 = await publishCommunicationDocument(h, "messages");
      const v2 = await publishCommunicationDocument(h, "messages");
      expect(v2.id).not.toBe(v1.id);
      const member = await signInMember(h);

      const result = await h.as(member.actor).registerAsIndividual(
        adultForm(competition, {
          consents: [...competition.documents, v1.id],
        })
      );
      expect(result).toMatchObject({ ok: true, status: "pending_payment" });
      expect(
        await h.db
          .select()
          .from(consentEvent)
          .where(
            and(
              eq(consentEvent.subjectId, member.userId),
              eq(consentEvent.purpose, "messages")
            )
          )
      ).toEqual([]);
    });

    it("does not record adult messages consent for an independent minor teen", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h, { ageGroups: ALL_AGES });
      const messagesDoc = await publishCommunicationDocument(h, "messages");
      const teen = await signInMember(h, { name: "Meera Iyer" });

      const result = await h.as(teen.actor).registerAsIndividual({
        ...adultForm(competition, {
          fullName: "Meera Iyer",
          dateOfBirth: "2011-05-12",
          consents: [...competition.documents, messagesDoc.id],
        }),
        guardian: {
          fullName: "Lakshmi Iyer",
          relationship: "parent",
          email: "lakshmi.iyer@example.com",
        },
      });
      expect(result).toMatchObject({ ok: true, status: "pending_guardian" });
      expect(
        await h.db
          .select()
          .from(consentEvent)
          .where(eq(consentEvent.purpose, "messages"))
      ).toEqual([]);
    });

    it("offers communications as optional for a guardian registering a child and records it only when ticked", async () => {
      const h = await createHarness();
      const first = await openToIndividuals(h, { ageGroups: ALL_AGES });
      const second = await openToIndividuals(h, { ageGroups: ALL_AGES });
      const family = await h.seed.guardian({
        name: "Kavita Desai",
        children: [{ fullName: "Isha Desai", age: 9 }],
      });
      const childId = family.childIds[0]!;
      const parent = await h.signIn(family.account);

      // Without a published communications document, form skips it cleanly.
      const withoutDoc = await h.as(parent).individualRegistrationForm({
        competitionSlug: first.slug,
        forChildId: childId,
      });
      expect(
        withoutDoc?.documents.some((doc) => doc.purpose === "communications")
      ).toBe(false);

      const commDoc = await publishCommunicationDocument(h, "communications");

      // With a published communications document, form offers it as optional.
      const withDoc = await h.as(parent).individualRegistrationForm({
        competitionSlug: first.slug,
        forChildId: childId,
      });
      expect(withDoc?.documents).toContainEqual({
        documentId: commDoc.id,
        purpose: "communications",
        title: "Consent to messages about the child",
        version: 1,
        href: guardianChildConsentsPath(childId),
        required: false,
      });

      const baseChildForm = (
        comp: typeof first,
        consents: string[] = comp.documents
      ) => {
        const {
          fullName: _n,
          dateOfBirth: _d,
          ...rest
        } = adultForm(comp, {
          consents,
        });
        return { ...rest, forChildId: childId };
      };

      // Unticked: registration succeeds, NO communications consent event recorded.
      const unticked = await h
        .as(parent)
        .registerAsIndividual(baseChildForm(first));
      expect(unticked).toMatchObject({ ok: true, status: "pending_payment" });
      expect(
        await h.db
          .select()
          .from(consentEvent)
          .where(
            and(
              eq(consentEvent.subjectId, childId),
              eq(consentEvent.purpose, "communications")
            )
          )
      ).toEqual([]);

      // Ticked: registration succeeds and records communications on participant_profile.
      const ticked = await h
        .as(parent)
        .registerAsIndividual(
          baseChildForm(second, [...second.documents, commDoc.id])
        );
      expect(ticked).toMatchObject({ ok: true, status: "pending_payment" });
      const events = await h.db
        .select()
        .from(consentEvent)
        .where(
          and(
            eq(consentEvent.subjectId, childId),
            eq(consentEvent.purpose, "communications")
          )
        );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        subjectType: "participant_profile",
        subjectId: childId,
        giverUserId: family.account.id,
        purpose: "communications",
        documentId: commDoc.id,
        action: "given",
        method: "web_form",
        competitionId: null,
      });
      const consentsView = await h.as(parent).childConsents({ childId });
      expect(consentsView.ok && consentsView.communications).toMatchObject({
        counts: true,
        state: { status: "given", documentId: commDoc.id },
      });
    });

    it("does not offer or record communication consent for a linked minor teen", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h, { ageGroups: ALL_AGES });
      const messagesDoc = await publishCommunicationDocument(h, "messages");
      const commDoc = await publishCommunicationDocument(h, "communications");
      const teen = await h.seed.member({ name: "Rohan Desai" });
      await h.seed.guardian({
        children: [{ fullName: "Rohan Desai", age: 15, loginUserId: teen.id }],
      });
      const rohan = await h.signIn(teen);

      const form = await h
        .as(rohan)
        .individualRegistrationForm({ competitionSlug: competition.slug });
      expect(
        form?.documents.some(
          (doc) =>
            doc.purpose === "messages" || doc.purpose === "communications"
        )
      ).toBe(false);

      const result = await h.as(rohan).registerAsIndividual(
        adultForm(competition, {
          consents: [...competition.documents, messagesDoc.id, commDoc.id],
        })
      );
      expect(result).toMatchObject({ ok: true, status: "pending_guardian" });
      const commEvents = await h.db.select().from(consentEvent);
      expect(
        commEvents.filter(
          (e) => e.purpose === "messages" || e.purpose === "communications"
        )
      ).toEqual([]);
    });
  });

  describe("international E.164 phone numbers", () => {
    it("accepts and encrypts a valid foreign E.164 phone when country is not India", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const member = await signInMember(h);

      const result = await h.as(member.actor).registerAsIndividual(
        adultForm(competition, {
          country: "GB",
          pinCode: "SW1A 1AA",
          city: "London",
          state: "England",
          phone: "+44 20 7946 0958",
        })
      );

      expect(result).toMatchObject({ ok: true, status: "pending_payment" });
      const [profile] = await h.db.select().from(participantProfile);
      expect(profile?.phoneCiphertext).toBeTruthy();
      expect(profile?.phoneCiphertext).not.toContain("7946");
      expect(
        h.deps.cipher.decrypt(PROFILE_PURPOSE.phone, profile!.phoneCiphertext!)
      ).toBe("+442079460958");
    });

    it("rejects invalid foreign phones and still rejects foreign or invalid Indian phones for India", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const member = await signInMember(h);
      const before = await participantRows(h);

      expect(
        await h.as(member.actor).registerAsIndividual(
          adultForm(competition, {
            country: "GB",
            pinCode: "SW1A 1AA",
            city: "London",
            state: "England",
            phone: "020 7946 0958",
          })
        )
      ).toEqual({ ok: false, error: "invalid_input", fields: ["phone"] });

      expect(
        await h.as(member.actor).registerAsIndividual(
          adultForm(competition, {
            country: "IN",
            phone: "+44 20 7946 0958",
          })
        )
      ).toEqual({ ok: false, error: "invalid_input", fields: ["phone"] });

      expect(
        await h.as(member.actor).registerAsIndividual(
          adultForm(competition, {
            country: "IN",
            phone: "5876543210",
          })
        )
      ).toEqual({ ok: false, error: "invalid_input", fields: ["phone"] });

      expect(await participantRows(h)).toEqual(before);
    });
  });
});
