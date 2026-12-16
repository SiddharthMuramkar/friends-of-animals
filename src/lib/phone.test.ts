import { describe, expect, it } from "vitest";

import {
  formatPhoneNumber,
  parseInternationalPhoneNumber,
  parsePhoneNumber,
  parsePhoneNumberForCountry,
  type E164Phone,
} from "./phone";

describe("parsePhoneNumber()", () => {
  it("reads a 10-digit Indian mobile number as +91 in E.164", () => {
    expect(parsePhoneNumber("9876543210")).toEqual({
      ok: true,
      e164: "+919876543210",
    });
  });

  it.each([
    "+91 98765 43210",
    "+919876543210",
    "+91-98765-43210",
    "919876543210",
    "09876543210",
    "0091 98765 43210",
    "(+91) 98765.43210",
    "  98765 43210  ",
  ])("reads %j as the same number", (written) => {
    expect(parsePhoneNumber(written)).toEqual({
      ok: true,
      e164: "+919876543210",
    });
  });

  it.each([
    ["", "nothing typed"],
    ["98765 4321", "nine digits"],
    ["98765 432109", "eleven digits"],
    ["5876543210", "an Indian number that is not a mobile"],
    ["022 2345 6789", "a landline"],
    ["98765 4321O", "a letter O for a zero"],
    ["+91 98765 43210 ext 2", "extra words"],
    ["9876543210+", "a stray plus"],
    ["+", "a lone plus"],
    ["९८७६५४३२१०", "Devanagari digits"],
    ["9".repeat(5000), "a very long string"],
  ])("refuses %j (%s)", (written) => {
    expect(parsePhoneNumber(written)).toEqual({ ok: false, reason: "invalid" });
  });

  it.each(["+44 20 7946 0958", "+1 202 555 0143", "0044 20 7946 0958"])(
    "says %j is from a country it does not send codes to",
    (written) => {
      expect(parsePhoneNumber(written)).toEqual({
        ok: false,
        reason: "unsupported_country",
      });
    }
  );
});

describe("parseInternationalPhoneNumber()", () => {
  it.each([
    ["+44 20 7946 0958", "+442079460958"],
    ["+442079460958", "+442079460958"],
    ["+1-202-555-0143", "+12025550143"],
    ["+1 (202) 555-0143", "+12025550143"],
    ["+65.9123.4567", "+6591234567"],
    ["  +91 98765 43210  ", "+919876543210"],
    ["+1234567", "+1234567"],
    ["+123456789012345", "+123456789012345"],
  ])("normalizes %j to %s", (written, e164) => {
    expect(parseInternationalPhoneNumber(written)).toEqual({
      ok: true,
      e164,
    });
  });

  it.each([
    ["", "nothing typed"],
    ["   ", "only spaces"],
    ["+", "a lone plus"],
    ["+0 44 20 7946 0958", "a country code starting with 0"],
    ["+123456", "six digits, shorter than E.164 minimum"],
    ["+1234567890123456", "sixteen digits, longer than E.164 maximum"],
    ["44 20 7946 0958", "missing leading plus"],
    ["07700 900123", "local UK number without country code"],
    ["7700 900123", "bare 10-digit number without country code"],
    ["0044 20 7946 0958", "double-zero exit prefix instead of plus"],
    ["+44 20 7946 0958 ext 2", "extra words"],
    ["+44 20 7946 0958+", "a stray trailing plus"],
    ["++44 20 7946 0958", "double plus"],
    ["+44 (20 7946 0958", "unbalanced parentheses"],
    ["+44 () 20 7946 0958", "empty parentheses"],
    ["+44--20-7946-0958", "repeated hyphens"],
    ["+44 20 7946 0958-", "trailing hyphen"],
    ["+ 44 20 7946 0958", "space after plus"],
    ["+44 20 7946 095O", "a letter O for a zero"],
    ["+९१ ९८७६५४३२१०", "Devanagari digits"],
  ])("refuses %j (%s)", (written) => {
    expect(parseInternationalPhoneNumber(written)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("parsePhoneNumberForCountry()", () => {
  it("keeps strict Indian mobile validation when country is IN", () => {
    expect(parsePhoneNumberForCountry("98765 43210", "IN")).toEqual({
      ok: true,
      e164: "+919876543210",
    });
    expect(parsePhoneNumberForCountry("+44 20 7946 0958", "IN")).toEqual({
      ok: false,
      reason: "unsupported_country",
    });
    expect(parsePhoneNumberForCountry("5876543210", "IN")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("accepts international E.164 numbers and rejects malformed ones outside India", () => {
    expect(parsePhoneNumberForCountry("+44 20 7946 0958", "GB")).toEqual({
      ok: true,
      e164: "+442079460958",
    });
    expect(parsePhoneNumberForCountry("+1-202-555-0143", "US")).toEqual({
      ok: true,
      e164: "+12025550143",
    });
    expect(parsePhoneNumberForCountry("7700 900123", "GB")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("formatPhoneNumber()", () => {
  it("groups an Indian mobile number the way it is read aloud", () => {
    expect(formatPhoneNumber("+919876543210" as E164Phone)).toBe(
      "+91 98765 43210"
    );
  });

  it("keeps a non-Indian E.164 number intact", () => {
    expect(formatPhoneNumber("+442079460958" as E164Phone)).toBe(
      "+442079460958"
    );
  });
});
