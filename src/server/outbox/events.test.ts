import { describe, expect, it } from "vitest";
import { z } from "zod";

import { workosSessionId, workosUserId } from "../identity/workos-identifiers";
import { EVENT_PAYLOADS } from "./events";

/**
 * The fields of `payload` that could carry personal data: anything but an
 * id (UUID), an enum, a whole number, a boolean or an ISO date, plus
 * "(undeclared keys)" when the payload keeps keys it doesn't declare
 * (z.looseObject, .catchall()). Widening this list is a decision for a
 * reviewer, not a side effect of a new event.
 */
function fieldsThatMayCarryPersonalData(payload: z.ZodObject): string[] {
  const fields = Object.entries(payload.shape)
    .filter(([, field]) => !isIdLike(field as z.ZodType))
    .map(([name]) => name);
  // Unset: extra keys are stripped. ZodNever: they are refused.
  const { catchall } = payload._zod.def;
  return catchall === undefined || catchall instanceof z.ZodNever
    ? fields
    : [...fields, "(undeclared keys)"];
}

function isIdLike(field: z.ZodType): boolean {
  if (field instanceof z.ZodOptional || field instanceof z.ZodNullable) {
    return isIdLike(field.unwrap() as z.ZodType);
  }
  return (
    field === workosSessionId ||
    field === workosUserId ||
    field instanceof z.ZodUUID ||
    field instanceof z.ZodEnum ||
    field instanceof z.ZodBoolean ||
    field instanceof z.ZodISODateTime ||
    field instanceof z.ZodISODate ||
    (field instanceof z.ZodNumberFormat && field.format === "safeint")
  );
}

describe("EVENT_PAYLOADS", () => {
  it("holds ids, enums, whole numbers, booleans and ISO dates only", () => {
    const offending = Object.entries(EVENT_PAYLOADS).flatMap(
      ([type, payload]) =>
        fieldsThatMayCarryPersonalData(payload).map(
          (field) => `${type}.${field}`
        )
    );
    expect(offending).toEqual([]);
  });

  it("permits only an opaque WorkOS session ID for revocation", () => {
    const schema = EVENT_PAYLOADS["identity.session_ended"];
    expect(
      schema.safeParse({
        providerSessionId: "session_01H93ZY4F80QPBEZ1R5B2SHQG8",
      }).success
    ).toBe(true);
    expect(
      schema.safeParse({ providerSessionId: "session_asha@example.test" })
        .success
    ).toBe(false);
    expect(schema.safeParse({ providerSessionId: "123456" }).success).toBe(
      false
    );
  });

  it("would refuse a payload field that could hold an address, a name or a code", () => {
    const payload = z.object({
      userId: z.uuid(),
      reason: z.enum(["expired", "revoked"]).optional(),
      attempts: z.int(),
      paid: z.boolean(),
      dueOn: z.iso.date(),
      at: z.iso.datetime(),
      email: z.email(),
      name: z.string(),
      code: z.string().regex(/^\d{6}$/),
      amount: z.number(),
      details: z.object({ userId: z.uuid() }),
    });

    expect(fieldsThatMayCarryPersonalData(payload)).toEqual([
      "email",
      "name",
      "code",
      "amount",
      "details",
    ]);
  });

  it("allows only opaque identities and approval IDs in WorkOS erasure", () => {
    const schema = EVENT_PAYLOADS["identity.workos_erasure_approved"];
    const valid = {
      providerUserId: "user_01H93ZY4F80QPBEZ1R5B2SHQG8",
      formerUserId: "00000000-0000-4000-8000-000000000001",
      privacyRequestId: "00000000-0000-4000-8000-000000000002",
    };
    expect(schema.safeParse(valid).success).toBe(true);
    expect(
      schema.safeParse({ ...valid, providerUserId: "asha@example.test" })
        .success
    ).toBe(false);
    expect(
      schema.safeParse({ ...valid, email: "asha@example.test" }).success
    ).toBe(false);
  });

  it("would refuse a payload that keeps keys it doesn't declare", () => {
    const declared = { userId: z.uuid() };

    for (const loose of [
      z.looseObject(declared),
      z.object(declared).catchall(z.string()),
      z.object(declared).catchall(z.uuid()),
    ]) {
      expect(fieldsThatMayCarryPersonalData(loose)).toEqual([
        "(undeclared keys)",
      ]);
    }
    expect(fieldsThatMayCarryPersonalData(z.object(declared))).toEqual([]);
    expect(fieldsThatMayCarryPersonalData(z.strictObject(declared))).toEqual(
      []
    );
  });
});
