import { describe, expect, it } from "vitest";

import en from "../../../../../../messages/en-IN/certificates.json";
import {
  CERTIFICATE_WAITS,
  READINESS_RETRY_MS,
} from "@/server/modules/certificates/domain/readiness";
import { waitingMessages } from "./waiting";

const waiting: Record<string, string> = en.certificates.waiting;

describe("why certificate PDFs wait (#358)", () => {
  it("says nothing when no PDF is still to be made", () => {
    expect(waitingMessages({ pending: false, waits: [] })).toEqual([]);
  });

  it("gives every reason the renderer waits for, in its order", () => {
    expect(
      waitingMessages({ pending: true, waits: ["address", "signatory"] })
    ).toEqual(["address", "signatory"]);
  });

  it("says PDFs are being made, and how long they can take, when nothing blocks them", () => {
    expect(waitingMessages({ pending: true, waits: [] })).toEqual([
      "generating",
    ]);
    const hours = READINESS_RETRY_MS / (60 * 60 * 1000);
    expect(waiting.generating).toContain(`up to ${hours} hours`);
  });

  it("has a message for every reason", () => {
    for (const key of [...CERTIFICATE_WAITS, "generating"])
      expect(waiting[key]?.trim()).toBeTruthy();
  });
});
