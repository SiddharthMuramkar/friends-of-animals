import { describe, expect, it } from "vitest";

import { helperStaysAway } from "./paths";

describe("where the helper stays away", () => {
  it.each([
    "/safeguarding",
    "/safeguarding/report",
    "/safeguarding/report/sent",
    "/consent/code",
    "/withdraw/abc",
    "/guardian-withdrawal",
    "/receipts/abc",
    "/invitations/abc",
    "/donate/checkout/123",
    "/donate/checkout/monthly/123",
    "/donate/thank-you",
    "/judge",
    "/judge/rounds/12",
    "/admin/settings",
    "/account/consents",
    "/account/auctions/LOT-1",
    "/guardian/children/1/consents",
    "/institution/registrations/FOA-1/pay",
    "/institution/registrations/FOA-1/payments/2",
    "/participant/registrations/1/pay",
    "/participant/registrations/1/receipt",
  ])("%s", (path) => {
    expect(helperStaysAway(path)).toBe(true);
  });

  it.each([
    "/",
    "/donate",
    "/schools",
    "/ngos",
    "/competitions/spring",
    "/dashboard",
    "/institution/competitions",
    "/institution/registrations/FOA-1",
    "/institution/registrations/FOA-1/students/new",
    "/participant/entries/new",
    "/account/security",
  ])("but not from %s", (path) => {
    expect(helperStaysAway(path)).toBe(false);
  });
});
