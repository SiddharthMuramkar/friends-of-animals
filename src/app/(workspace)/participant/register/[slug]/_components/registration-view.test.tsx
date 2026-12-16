import { expect, it, vi } from "vitest";

import competitionsMessages from "@/../messages/en-IN/competitions.json";
import { MESSAGES_CONSENT_DRAFT } from "@/content/legal/messages-consent";
import { createApp } from "@/server/app";
import { parseConsentDocumentBody } from "@/server/modules/consent/domain/document-body";
import { insertConsentDocumentVersion } from "@/server/modules/consent/insert-version";
import {
  adultForm,
  openToIndividuals,
} from "@/server/modules/participants/testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { RegistrationView } from "./registration-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

it("stops before contact and consent fields for known minors in production", async () => {
  const h = await createHarness();
  h.clock.set("2027-01-15T18:29:59.999Z");
  const previous = await openToIndividuals(h, { name: "Paws 2027" });
  const competition = await openToIndividuals(h, { name: "Wings 2027" });
  const independent = await h.signIn(await h.seed.member());
  expect(
    await h.as(independent).registerAsIndividual({
      ...adultForm(previous, { dateOfBirth: "2009-01-16" }),
      guardian: {
        fullName: "Test Guardian",
        relationship: "parent",
        email: "guardian@example.test",
      },
    })
  ).toMatchObject({ ok: true, status: "pending_guardian" });
  const teen = await h.seed.member();
  const family = await h.seed.guardian({
    children: [{ fullName: "Test Teen", age: 15, loginUserId: teen.id }],
  });
  const linked = await h.signIn(teen);
  const parent = await h.signIn(family.account);
  const app = createApp({ ...h.deps, appEnv: "production" });
  const input = { competitionSlug: competition.slug };
  const requests = {
    independent: app.as(independent).individualRegistrationForm(input),
    linked: app.as(linked).individualRegistrationForm(input),
    guardian: app.as(parent).individualRegistrationForm({
      ...input,
      forChildId: family.childIds[0]!,
    }),
  };

  for (const [who, request] of Object.entries(requests)) {
    const form = await request;
    if (!form) throw new Error("No registration view");
    const html = await renderHtml(<RegistrationView form={form} />);

    expect
      .soft(
        visibleText(html).includes(
          "Individual registration for under-18s is coming soon."
        ),
        who
      )
      .toBe(true);
    expect.soft(/<(form|input|select)\b/.test(html), who).toBe(false);
  }

  h.clock.advance(1);
  const form = await app.as(independent).individualRegistrationForm(input);
  if (!form) throw new Error("No adult registration form");
  const html = await renderHtml(<RegistrationView form={form} />);

  expect(html).toContain('name="phone"');
  expect(html).toContain('name="pinCode"');
  expect(html).toContain('name="consents"');
});

it("renders the Participate as an Individual button and an unticked optional communication consent checkbox", async () => {
  const h = await createHarness();
  const competition = await openToIndividuals(h, { name: "Paws 2027" });
  const { title, ...body } = MESSAGES_CONSENT_DRAFT;
  const parsed = parseConsentDocumentBody(body);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const messagesDoc = await h.db.transaction((tx) =>
    insertConsentDocumentVersion(
      tx,
      { now: h.clock.now(), publishedByUserId: null },
      { purpose: "messages", title, body: parsed.body, legalRevisionId: null }
    )
  );
  const member = await h.signIn(await h.seed.member());
  const form = await h
    .as(member)
    .individualRegistrationForm({ competitionSlug: competition.slug });
  if (!form) throw new Error("No registration form");

  const html = await renderHtml(<RegistrationView form={form} />);

  expect(visibleText(html)).toContain("Participate as an Individual");
  expect(competitionsMessages.competitions.detail.routes.self.register).toBe(
    "Participate as an Individual"
  );
  // Required consent boxes are marked required.
  const requiredInput = new RegExp(
    `<input[^>]*value="${competition.documents[0]}"[^>]*>`
  ).exec(html);
  expect(requiredInput).not.toBeNull();
  expect(requiredInput![0]).toMatch(/\brequired\b/);
  // Optional communication consent box is unticked by default and not required.
  const commInput = new RegExp(
    `<input[^>]*value="${messagesDoc.id}"[^>]*>`
  ).exec(html);
  expect(commInput).not.toBeNull();
  expect(commInput![0]).not.toMatch(/\bchecked\b/);
  expect(commInput![0]).not.toMatch(/\brequired\b/);
  expect(visibleText(html)).toContain(
    "Email me news and updates from Friends of Animals. (optional)"
  );
  expect(html).toContain('href="/account/consents"');
});

it("renders an unticked optional communications consent checkbox when a guardian registers a child", async () => {
  const h = await createHarness();
  const competition = await openToIndividuals(h, {
    name: "Paws 2027",
    ageGroups: [
      { label: "6–12", minAge: 6, maxAge: 12 },
      { label: "Adults", minAge: 18, maxAge: 99 },
    ],
  });
  const { title: _title, ...body } = MESSAGES_CONSENT_DRAFT;
  const parsed = parseConsentDocumentBody(body);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const commDoc = await h.db.transaction((tx) =>
    insertConsentDocumentVersion(
      tx,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "communications",
        title: "Consent to messages about the child",
        body: parsed.body,
        legalRevisionId: null,
      }
    )
  );
  const family = await h.seed.guardian({
    children: [{ fullName: "Isha Desai", age: 9 }],
  });
  const childId = family.childIds[0]!;
  const parent = await h.signIn(family.account);
  const form = await h.as(parent).individualRegistrationForm({
    competitionSlug: competition.slug,
    forChildId: childId,
  });
  if (!form) throw new Error("No child registration form");

  const html = await renderHtml(<RegistrationView form={form} />);

  const commInput = new RegExp(`<input[^>]*value="${commDoc.id}"[^>]*>`).exec(
    html
  );
  expect(commInput).not.toBeNull();
  expect(commInput![0]).not.toMatch(/\bchecked\b/);
  expect(commInput![0]).not.toMatch(/\brequired\b/);
  expect(visibleText(html)).toContain(
    "I give permission for my child to take part (optional)"
  );
  expect(visibleText(html)).not.toContain("(optional) (optional)");
  expect(visibleText(html)).toContain(
    "Send me messages and updates about my child. (optional)"
  );
  expect(html).toContain(`href="/guardian/children/${childId}/consents"`);
  expect(visibleText(html)).toContain("Participate as an Individual");
});
