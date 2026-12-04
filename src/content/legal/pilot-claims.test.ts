import { describe, expect, it } from "vitest";

import pricingMessages from "../../../messages/en-IN/pricing.json";
import refundsMessages from "../../../messages/en-IN/refunds.json";
import { LEGAL_DOCS, type LegalDoc, type LegalInline } from ".";

// #370: the policy pages promise only what the pilot does, and keep every
// duty the law places on FOA. The words removed here are checked by
// phrase, so a later edit that brings one back fails.

function plain(text: LegalInline[]): string {
  return text
    .map((i) => {
      if (typeof i === "string") return i;
      if ("strong" in i) return i.strong;
      if ("link" in i) return i.link;
      if ("fact" in i) return "";
      return plain(i.clause) + plain(i.otherwise ?? []);
    })
    .join("");
}

function textOf(doc: LegalDoc): string {
  return [
    ...doc.short.map(plain),
    ...doc.sections.flatMap((section) => [
      section.title,
      ...section.blocks.flatMap((block) =>
        "p" in block ? [plain(block.p)] : block.list.map(plain)
      ),
    ]),
  ].join("\n");
}

const privacy = textOf(LEGAL_DOCS.privacy);
const terms = textOf(LEGAL_DOCS.terms);
const safeguarding = textOf(LEGAL_DOCS.safeguarding);
const childProtection = textOf(LEGAL_DOCS.childProtection);
const allPolicies = [privacy, terms, safeguarding, childProtection].join("\n");
const refunds = JSON.stringify(refundsMessages);
const pricing = JSON.stringify(pricingMessages);

describe("claims the pilot can't keep are gone", () => {
  it("promises no guaranteed reply time: FOA aims to reply within 48 hours", () => {
    expect(privacy).not.toMatch(/we reply within 48 hours/i);
    expect(privacy).not.toMatch(/acknowledge every request within 48 hours/i);
    expect(privacy.match(/aim to reply within 48 hours/g)).toHaveLength(2);
  });

  it("says nothing about counting or measuring visits: the site has no analytics", () => {
    expect(privacy).not.toMatch(/count(s)? visits/i);
    expect(privacy).not.toMatch(/measure visits/i);
    expect(privacy).not.toMatch(/analytics/i);
  });

  it("gives no one but the safeguarding lead and deputy sight of safeguarding cases", () => {
    expect(allPolicies).not.toMatch(/most senior administrator/i);
  });

  it("names no SMS provider", () => {
    expect(privacy).not.toMatch(/email and SMS/i);
  });

  it("makes no school-route promise of signed forms or SMS confirmation", () => {
    expect(allPolicies).not.toMatch(/collects signed forms/i);
    expect(allPolicies).not.toMatch(/confirm by SMS/i);
  });

  it("marks the school-route consent wording as pending legal review", () => {
    expect(privacy).toMatch(/school route[^.]*pending legal review/i);
  });

  it("gives a certificate only for an accepted entry", () => {
    expect(terms).not.toMatch(/every participant gets a certificate/i);
    expect(terms).toMatch(/entry is accepted[^.]*participation certificate/i);
  });

  it("says the pilot charges no fees (#370)", () => {
    expect(terms).toMatch(/no fees/i);
    expect(refunds).toMatch(/no fees/i);
    expect(pricing).toMatch(/no fee/i);
    expect(refunds).not.toMatch(/fee back in full/i);
    expect(refunds).not.toMatch(/monthly gift/i);
  });
});

describe("donations open in the copy (#503)", () => {
  it("no longer says donations are closed or that the site takes no payments", () => {
    for (const text of [terms, refunds, pricing]) {
      expect(text).not.toMatch(/donations are not open/i);
      expect(text).not.toMatch(/takes no donations/i);
    }
    expect(pricing).not.toMatch(/don't take payments/i);
  });

  it("offers one-time online giving through Razorpay, only once it is open", () => {
    for (const text of [terms, refunds, pricing])
      expect(text).toMatch(/when online giving is open[^.]*Razorpay/i);
    expect(terms).not.toMatch(/monthly/i);
  });

  it("refunds a gift paid from outside India and leaves other refunds to counsel", () => {
    for (const text of [terms, refunds]) {
      expect(text).toMatch(/outside India[^.]*refund it in full/i);
      expect(text).toMatch(
        /refunds? of other (gifts|donations)[^.]*pending legal review/i
      );
    }
  });

  it("promises no tax benefit on a receipt", () => {
    expect(terms).toMatch(/receipts? (don’t|do not) carry a tax section/i);
    expect(terms).not.toMatch(/tax deduction|tax benefit|tax exempt/i);
  });

  it("tells donors what we collect, and that card and bank details stay with Razorpay", () => {
    expect(privacy).toMatch(/Donors:[^\n]*name[^\n]*email/);
    expect(privacy).toMatch(
      /card, UPI or bank details[^.]*Razorpay[^.]*we don’t keep them/i
    );
  });
});

describe("the service providers", () => {
  it.each([
    ["WorkOS", /WorkOS[^\n]*sign-in codes and invitations[^\n]*United States/],
    ["Neon", /Neon[^.\n]*Singapore/],
    ["Sentry", /Sentry[^.\n]*European Union/],
    ["Razorpay", /Razorpay processes donation payments[^\n]*India/],
    ["Resend", /Resend sends[^\n]*receipt[^\n]*United States/],
  ])("names %s and where it keeps data", (_name, pattern) => {
    expect(privacy).toMatch(pattern);
  });

  // ADR-0011: WorkOS sends its sign-in codes and invitations through FOA's
  // Resend account, so Resend holds those emails too.
  it("says that Resend also sends WorkOS's sign-in codes and invitations", () => {
    expect(privacy).toMatch(/WorkOS[^\n]*sends them through Resend/);
    expect(privacy).toMatch(
      /Resend sends[^\n]*WorkOS’s sign-in codes and invitations[^\n]*United States/
    );
  });

  it("says where a provider or location is still undecided", () => {
    expect(privacy).toMatch(
      /app email is unavailable[^\n]*pending legal review/i
    );
    expect(privacy).toMatch(/log archive[^.\n]*pending legal review/i);
    expect(privacy).not.toMatch(/Amazon Web Services/i);
    expect(privacy).toMatch(/files[^.\n]*pending legal review/i);
  });
});

describe("duties the law places on FOA stay", () => {
  it("still tells the people affected and the Data Protection Board about a breach, as the law requires", () => {
    expect(privacy).not.toMatch(/within 72 hours/i);
    expect(privacy).toMatch(
      /breach[^.]*tell you and the Data Protection Board of India/i
    );
    expect(privacy).toMatch(/full report as the law requires/i);
  });

  it("still reports suspected abuse under POCSO", () => {
    for (const text of [safeguarding, childProtection]) {
      expect(text).toMatch(
        /report it to the police or the Special Juvenile Police Unit/
      );
      expect(text).toMatch(/Protection of Children from Sexual Offences Act/);
    }
  });

  it("keeps the 365-day logs, police verification and the deputy safeguarding lead", () => {
    expect(privacy).toMatch(/kept for 365 days/);
    expect(childProtection).toMatch(/police verification/);
    expect(safeguarding).toMatch(/police verification/);
    expect(childProtection).toMatch(/Safeguarding Lead, with a deputy/);
  });

  it("aims to resolve requests within 30 days, never guarantees it (counsel A11)", () => {
    expect(privacy).not.toMatch(/(?<!aim to )resolve(?: it)? within 30 days/);
    expect(
      privacy.match(/aim to resolve(?: it)? within 30 days/g)
    ).toHaveLength(2);
  });

  it("keeps the grievance officer, the rights and the retention periods", () => {
    expect(privacy).toMatch(/complain to the Data Protection Board of India/);
    expect(privacy).toMatch(/aim to resolve it within 30 days/);
    expect(privacy).toMatch(/Safeguarding records: 7 years/);
  });
});
