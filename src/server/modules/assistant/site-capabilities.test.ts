import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import { createHarness } from "@/test/harness";

describe("siteCapabilities", () => {
  it("reports everything closed on a new production site, to anyone", async () => {
    const h = await createHarness({
      appEnv: "production",
      emailReady: false,
    });

    // As a new site is: no storage and no processing set up.
    const app = createApp({
      ...h.deps,
      files: { ...h.deps.files, appEnv: "production", processing: undefined },
    });

    expect(await app.as(h.visitor()).siteCapabilities()).toEqual({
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
      emails: false,
      uploads: false,
      consentUploads: false,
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
      emails: true,
      uploads: true,
      consentUploads: true,
    });
  });
});
