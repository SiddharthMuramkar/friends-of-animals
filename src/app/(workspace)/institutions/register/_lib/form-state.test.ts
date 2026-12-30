import { describe, expect, it } from "vitest";

import {
  registeredInstitution,
  signedInStaff,
} from "@/server/modules/institutions/testing";
import { createHarness } from "@/test/harness";

import { afterResult, sentValues, START, valuesFrom } from "./form-state";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
}

describe("the registration form's state", () => {
  it("starts empty, with India as the country", () => {
    expect(START.values.country).toBe("India");
    expect(START.values.name).toBe("");
    expect(START.values.authorisedPersonPhone).toBe("");
    expect(START.errors).toEqual([]);
  });

  it("reads every field as text, and nothing else the browser sends", () => {
    const values = valuesFrom(
      form({
        name: "Sunrise School",
        authorisedPersonPhone: "90000 00203",
        expectedParticipants: "240",
        extra: "x",
      })
    );

    expect(values).toMatchObject({
      name: "Sunrise School",
      authorisedPersonPhone: "90000 00203",
      expectedParticipants: "240",
      city: "",
    });
    expect(values).not.toHaveProperty("extra");
  });

  it("keeps what was typed and marks the fields the use case refused", () => {
    const values = {
      ...START.values,
      pinCode: "011001",
      authorisedPersonPhone: "020 2612 3456",
    };

    const next = afterResult(START, values, {
      ok: false,
      error: "invalid_input",
      fields: ["pinCode", "authorisedPersonPhone", "notAField"],
    });

    expect(next).toEqual({
      attempt: 1,
      values,
      errors: ["pinCode", "authorisedPersonPhone"],
      alert: "invalid_input",
    });
  });

  it("says when the person already has an open registration", () => {
    expect(
      afterResult(START, START.values, {
        ok: false,
        error: "already_registered",
      })
    ).toMatchObject({ errors: [], alert: "already_registered" });
  });

  it("fills in a registration FOA sent back, so only the mistake is typed again", async () => {
    const h = await createHarness();
    const { actor, institutionId } = await registeredInstitution(h, {
      pinCode: "411009",
    });
    const staff = await signedInStaff(h);
    await h.as(staff).decideInstitution({
      institutionId,
      decision: "reject",
      reason: "The PIN code is for another town.",
    });
    const sent = await h.as(actor).getMyInstitution();
    if (!sent.ok) throw new Error("nothing was registered");

    const values = sentValues(sent.institution);
    expect(values).toMatchObject({ name: sent.institution.name });
    expect(Object.values(values).every(Boolean)).toBe(true);

    // The form sends text: every filled-in answer is accepted as it stands.
    await expect(
      h.as(actor).registerInstitution({ ...values, pinCode: "411001" })
    ).resolves.toMatchObject({ ok: true });
    const again = await h.as(actor).getMyInstitution();
    expect(again).toMatchObject({
      institution: {
        ...sent.institution,
        id: expect.any(String),
        pinCode: "411001",
        status: "pending_verification",
        statusReason: null,
      },
    });
  });

  it("leaves a mobile number FOA no longer holds to be typed again", async () => {
    const h = await createHarness();
    const { actor } = await registeredInstitution(h);
    const sent = await h.as(actor).getMyInstitution();
    if (!sent.ok) throw new Error("nothing was registered");
    expect(
      sentValues({ ...sent.institution, authorisedPersonPhone: null })
        .authorisedPersonPhone
    ).toBe("");
  });
});
