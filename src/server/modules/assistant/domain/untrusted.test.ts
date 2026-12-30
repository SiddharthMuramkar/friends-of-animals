import { describe, expect, it } from "vitest";

import { plainLine, publicQuery } from "./untrusted";

describe("publicQuery", () => {
  it.each([
    ["dog bite care 98765 43210", "dog bite care"],
    ["call +91-98765-43210 about parvo", "call about parvo"],
    ["parvo (022) 2345 6789 vet", "parvo ( vet"],
    ["mail riya.sharma@example.com cow", "mail cow"],
    ["pay riya@okbank cow", "pay cow"],
    ["born 12/03/2014 cat allergy", "born cat allergy"],
    ["aadhaar 1234 5678 9012 pigeon", "aadhaar pigeon"],
    ["id 12345678 pigeon", "id pigeon"],
    ["कुत्ता ९८७६५४३२१०", "कुत्ता"],
  ])("takes the private part out of %j", (query, left) => {
    expect(publicQuery(query)).toBe(left);
  });

  it.each([
    "vet near 560001",
    "kite festival 2027 bird rescue",
    "rabies vaccine day 0 3 7 14 28",
  ])("keeps %j", (query) => {
    expect(publicQuery(query)).toBe(query);
  });
});

describe("plainLine", () => {
  it("shows what was hidden as a gap, joins lines and cuts", () => {
    expect(plainLine("Safe\u200B\u{E0041}\u{E0042}\nplace\u202E ", 40)).toBe(
      "Safe place"
    );
    expect(plainLine("abcdefghij", 5)).toBe("abcd…");
  });

  it("keeps the joiners Indian scripts need", () => {
    expect(plainLine("क्\u200Dष", 10)).toBe("क्\u200Dष");
  });
});
