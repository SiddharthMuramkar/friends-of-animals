import { describe, expect, it } from "vitest";

import { createHarness } from "@/test/harness";

describe("siteCapabilities", () => {
  it("reports everything closed on a new production site, to anyone", async () => {
    const h = await createHarness({ appEnv: "production" });

    expect(await h.as(h.visitor()).siteCapabilities()).toEqual({
      signUp: false,
      schoolStudents: false,
      childAccounts: false,
      donations: false,
      monthlyDonations: false,
      volunteering: false,
      clubs: false,
      auctions: false,
      contactForm: false,
      competitionOpen: false,
    });
  });

  it("follows the switches", async () => {
    const h = await createHarness();
    const admin = await h.signIn(await h.seed.superAdmin());
    await h.as(admin).changeSetting({ key: "clubs.enabled", value: true });
    await h
      .as(admin)
      .changeSetting({ key: "donations.recurringEnabled", value: true });

    expect(await h.as(h.visitor()).siteCapabilities()).toMatchObject({
      clubs: true,
      donations: false,
      monthlyDonations: false,
    });
  });
});
