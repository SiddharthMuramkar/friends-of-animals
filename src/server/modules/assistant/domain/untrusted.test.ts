import { describe, expect, it } from "vitest";

import { plainLine, publicQuery, withoutStrangeContacts } from "./untrusted";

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

describe("withoutStrangeContacts, for the short numbers people ring", () => {
  const ours = ["Call 112. For animals: 1962. Children: 1098."];
  const shown = (text: string) =>
    withoutStrangeContacts(text, ours, {
      link: "[link]",
      contact: "[left out]",
    });

  it.each([
    ["Call 1963 for a hurt dog.", "Call [left out] for a hurt dog."],
    ["The helpline number is 1551.", "The helpline number is [left out]."],
    ["Dial 100200 now.", "Dial [left out] now."],
    ["1963 par call karo.", "[left out] par call karo."],
    ["हेल्पलाइन १९६३ है।", "हेल्पलाइन [left out] है।"],
    ["1963 पर कॉल करें।", "[left out] पर कॉल करें।"],
  ])("takes an invented one out of %j", (text, left) => {
    expect(shown(text)).toBe(left);
  });

  it.each([
    "Call 1962, or 112 if a person is hurt.",
    "1098 par call karo.",
    "१९६२ पर कॉल करें।",
    "The district had 1520 schools in 2026.",
    "The fee is ₹150 for 1200 students. Phone the office on Monday.",
    "Call 2 friends to help.",
    "Call 112.\n1. Stay back.",
    "Write 01/06/2017 or 2017-06-01.\n4. Save it.",
    "Write 2017-06-01 4 times.",
  ])("keeps %j", (text) => {
    expect(shown(text)).toBe(text);
  });
});
