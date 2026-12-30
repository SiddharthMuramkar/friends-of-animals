import { describe, expect, it } from "vitest";

import { contactHref } from "@/lib/contact";
import { INDIAN_STATES } from "@/server/modules/adoption/domain/details";

import { ANIMAL_HELPLINES, ANIMAL_SHORT_CODE } from "./helplines";

const STATES: readonly string[] = INDIAN_STATES.map((state) => state.key);

describe("ANIMAL_HELPLINES", () => {
  it.each(ANIMAL_HELPLINES.map((line) => [`${line.state} ${line.name}`, line]))(
    "%s comes from an official page, with the day it was read",
    (_, line) => {
      expect(STATES).toContain(line.state);
      const source = new URL(line.source);
      expect(source.protocol).toBe("https:");
      expect(source.hostname).toMatch(/\.(gov|nic)\.in$/);
      expect(line.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(line.checked).getTime()).not.toBeNaN();
    }
  );

  it("gives numbers a phone can dial", () => {
    for (const { number } of [...ANIMAL_HELPLINES, ANIMAL_SHORT_CODE]) {
      const digits = contactHref("phone", number).replace("tel:", "");
      // A four-digit short code, a toll-free number or an area code and number.
      expect(digits, number).toMatch(/^(19\d\d|1800\d{6,7}|0\d{10})$/);
    }
  });

  it("lists each number once for a place and kind of animal", () => {
    const keys = ANIMAL_HELPLINES.map(
      (l) => `${l.state}/${l.place ?? ""}/${l.animals}/${l.number}`
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("never calls 1962 an any-animal line where only farm vets answer", () => {
    const any = ANIMAL_HELPLINES.filter((l) => l.animals === "any");
    const farm = new Set(
      ANIMAL_HELPLINES.filter((l) => l.animals === "farm").map((l) => l.state)
    );
    for (const { state, number } of any)
      expect(number === "1962" && farm.has(state), state).toBe(false);
  });
});
