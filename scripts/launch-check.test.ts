import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { eq, sql } from "drizzle-orm";
import { describe, expect, it, onTestFinished } from "vitest";

import {
  clamavSnapshot,
  competition,
  competitionFee,
  consentDocument,
  messageTemplate,
  setting,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import type { LegalReviewPage } from "@/server/modules/cms/domain/legal-review";
import { createHarness, type Harness } from "@/test/harness";

import {
  formatLaunchCheckReport,
  runLaunchCheck,
  type LaunchCheckItem,
} from "./launch-check-report";

const SCRIPT = fileURLToPath(new URL("./launch-check.ts", import.meta.url));
const TSX = createRequire(import.meta.url).resolve("tsx/cli");

const R2_ENV: Record<string, string> = {
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_BUCKET: "foa-files-prod",
  R2_WEB_ACCESS_KEY_ID: "web_key_never_print",
  R2_WEB_SECRET_ACCESS_KEY: "web_secret_never_print",
  R2_WORKER_ACCESS_KEY_ID: "worker_key_never_print",
  R2_WORKER_SECRET_ACCESS_KEY: "worker_secret_never_print",
  R2_MEDIA_ACCESS_KEY_ID: "media_key_never_print",
  R2_MEDIA_SECRET_ACCESS_KEY: "media_secret_never_print",
};

const FULL_FAKE_ENV: Record<string, string> = {
  APP_ENV: "production",
  ...R2_ENV,
  RESEND_API_KEY: "re_fake_secret_token_9f8e7d6c5b4a",
  RESEND_REPLY_TO: "reply-secret-addr@example.com",
  SANDBOX_REGION: "sin1",
  SANDBOX_CERTIFICATE_SNAPSHOT_ID: "snap_cert_fake_12345",
  SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_clamav_fake_67890",
  SANDBOX_CLAMAV_AUTO_REFRESH: "false",
  OFFSITE_COPY_ENABLED: "false",
  CSP_MODE: "report-only",
  FILE_PROCESSING: "scan,images",
};

const FULL_OFFSITE_ENV: Record<string, string> = {
  ...FULL_FAKE_ENV,
  OFFSITE_COPY_ENABLED: "true",
  OFFSITE_SOURCE_BUCKETS: "foa-private-prod,foa-public-prod",
  OFFSITE_R2_ACCESS_KEY_ID: "r2_access_key_never_print_111",
  OFFSITE_R2_SECRET_ACCESS_KEY: "r2_secret_key_never_print_222",
  B2_S3_ENDPOINT: "https://s3.us-west-004.backblazeb2.example",
  B2_REGION: "us-west-004",
  B2_BUCKET: "foa-offsite-backups",
  B2_KEY_ID: "b2_key_id_never_print_333",
  B2_APPLICATION_KEY: "b2_app_key_never_print_444",
};

function legalBody(paragraph: string) {
  return {
    short: [["Short summary."]],
    sections: [{ id: "about", title: "About", blocks: [{ p: [paragraph] }] }],
  };
}

async function storeSetting(
  h: Harness,
  key: string,
  value: string | boolean,
  signOffIssue: number | null = null
) {
  const stored = { value, signOffIssue, updatedAt: h.clock.now() };
  await h.db
    .insert(setting)
    .values({ key, ...stored })
    .onConflictDoUpdate({ target: setting.key, set: stored });
}

/** One check, and its line in the printed report. */
async function checkOf(
  h: Harness,
  id: LaunchCheckItem["id"],
  env: Record<string, string> = FULL_FAKE_ENV
) {
  const report = await runLaunchCheck({ db: h.db, env, now: h.clock.now() });
  const check = report.checks.find((item) => item.id === id)!;
  const line = formatLaunchCheckReport(report)
    .split("\n")
    .find((text) => text.includes(`] ${check.label}:`));
  return { ...check, line };
}

/** Everything a first contest needs. */
async function seedLaunchReadyDatabase(h: Harness) {
  const admin = await h.seed.superAdmin();
  const actor = await h.signIn(admin);
  await h.seed.grant(admin, {
    role: "content_manager",
    scope: { type: "global" },
  });

  // 1. Publish and approve all 4 CMS legal pages + approve refunds.
  const cmsLegalPages: Array<{
    key:
      | "legal_privacy"
      | "legal_terms"
      | "legal_safeguarding"
      | "legal_child_protection";
    page: LegalReviewPage;
  }> = [
    { key: "legal_privacy", page: "privacy" },
    { key: "legal_terms", page: "terms" },
    { key: "legal_safeguarding", page: "safeguarding" },
    { key: "legal_child_protection", page: "childProtection" },
  ];

  for (const { key, page } of cmsLegalPages) {
    const saved = await h
      .as(actor)
      .saveDraft({ key, body: legalBody(`Reviewed ${page} text.`) });
    if (!saved.ok) throw new Error(JSON.stringify(saved));

    if (page === "privacy" || page === "terms") {
      const reviews = await h.as(actor).listLegalReviews();
      const draftRef = reviews.find((r) => r.page === page)?.draft?.text.ref;
      if (!draftRef) throw new Error(`Missing draft ref for ${page}`);
      const approved = await h.as(actor).recordLegalReview({
        page,
        versionRef: draftRef,
        reference: `counsel-approval-${page}`,
      });
      if (!approved.ok) throw new Error(JSON.stringify(approved));
    }

    const published = await h.as(actor).publishRevision({
      revisionId: saved.revisionId,
      ...(page === "privacy" || page === "terms" ? { confirmVersion: 1 } : {}),
    });
    if (!published.ok) throw new Error(JSON.stringify(published));

    if (page !== "privacy" && page !== "terms") {
      const reviews = await h.as(actor).listLegalReviews();
      const shownRef = reviews.find((r) => r.page === page)?.shown?.ref;
      if (!shownRef) throw new Error(`Missing shown ref for ${page}`);
      const approved = await h.as(actor).recordLegalReview({
        page,
        versionRef: shownRef,
        reference: `counsel-approval-${page}`,
      });
      if (!approved.ok) throw new Error(JSON.stringify(approved));
    }
  }

  const allReviews = await h.as(actor).listLegalReviews();
  const refundsRef = allReviews.find((r) => r.page === "refunds")?.shown?.ref;
  if (!refundsRef) throw new Error("Missing refunds ref");
  const refundsApproved = await h.as(actor).recordLegalReview({
    page: "refunds",
    versionRef: refundsRef,
    reference: "counsel-approval-refunds",
  });
  if (!refundsApproved.ok) throw new Error(JSON.stringify(refundsApproved));

  // 2. Publish complete site_facts including certificateSignatory.
  const siteFactsDraft = await h.as(actor).saveDraft({
    key: "site_facts",
    body: {
      email: "contact@example.com",
      phone: "+91 99999 00001",
      address: "100 Animal Kindness Road, Bengaluru 560001",
      socials: ["https://instagram.com/examplefoa"],
      grievanceOfficer: {
        name: "Asha Rao",
        email: "grievance@example.com",
      },
      certificateSignatory: {
        name: "Dr. Meera Nair",
        title: "Managing Trustee",
      },
    },
  });
  if (!siteFactsDraft.ok) throw new Error(JSON.stringify(siteFactsDraft));
  const publishedFacts = await h
    .as(actor)
    .publishRevision({ revisionId: siteFactsDraft.revisionId });
  if (!publishedFacts.ok) throw new Error(JSON.stringify(publishedFacts));

  // 3. Set org.* tax facts and org.foaFacilityAddress.
  const now = h.clock.now();
  const orgSettings: Array<[string, string]> = [
    ["org.legalName", "Friends of Animals Trust"],
    ["org.registrationType", "Public Charitable Trust"],
    ["org.registrationNumber", "TRUST-KA-2026-0001"],
    ["org.pan", "AAAAT1234A"],
    [
      "org.foaFacilityAddress",
      "Friends of Animals Receiving Desk, 100 Animal Kindness Road, Bengaluru 560001",
    ],
  ];
  for (const [key, value] of orgSettings) await storeSetting(h, key, value);

  // 4. Populate DLT template IDs on every seeded SMS template.
  const smsTemplates = await h.db
    .select({ id: messageTemplate.id, key: messageTemplate.key })
    .from(messageTemplate)
    .where(eq(messageTemplate.channel, "sms"));
  for (const [index, row] of smsTemplates.entries()) {
    await h.db
      .update(messageTemplate)
      .set({ dltTemplateId: `17071690000000000${index + 10}` })
      .where(eq(messageTemplate.id, row.id));
  }

  // 5. Add a published contest with a 0-paise (free) fee row.
  const compId = uuidv7(now);
  await h.db.insert(competition).values({
    id: compId,
    code: "PAWS27",
    slug: "paws-2027",
    name: "Paws for Kindness 2027",
    participation: "institutions",
    disciplines: ["drawing"],
    status: "published",
    publishedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await h.db.insert(competitionFee).values({
    competitionId: compId,
    route: "institution",
    amountMinor: 0n,
    currency: "INR",
    updatedAt: now,
  });

  // 6. Publish the other consent documents (publishing the privacy page made
  // its notice), sign off the switches and add the second person a results
  // release needs.
  await h.db.insert(consentDocument).values(
    (
      [
        "competition_terms",
        "participation",
        "school_participation_declaration",
      ] as const
    ).map((purpose) => ({
      id: uuidv7(now),
      purpose,
      version: 1,
      title: purpose,
      body: legalBody("Synthetic text."),
      publishedAt: now,
    }))
  );
  await storeSetting(h, "auth.signupMode", "listed", 12);
  await storeSetting(h, "children.schoolConsentEnabled", true, 13);
  await h.seed.grant(await h.seed.member(), {
    role: "competition_manager",
    scope: { type: "global" },
  });
}

describe("runLaunchCheck", () => {
  it("reports every launch blocker on an empty database and empty environment", async () => {
    const h = await createHarness();

    const report = await runLaunchCheck({
      db: h.db,
      env: {},
      now: h.clock.now(),
    });

    expect(report.ok).toBe(false);
    const byId = new Map(report.checks.map((c) => [c.id, c]));
    expect(byId.get("legal_reviews")?.ok).toBe(false);
    expect(byId.get("site_facts")?.ok).toBe(false);
    expect(byId.get("site_facts")?.detail).toContain(
      "certificateSignatoryName"
    );
    expect(byId.get("site_facts")?.detail).toContain(
      "certificateSignatoryTitle"
    );
    expect(byId.get("consent_documents")?.ok).toBe(false);
    expect(byId.get("signup")?.ok).toBe(false);
    expect(byId.get("results_staff")?.ok).toBe(false);
    expect(byId.get("file_processing")?.ok).toBe(false);
    expect(byId.get("email_provider")?.ok).toBe(false);
    expect(byId.get("sandbox_snapshots")?.ok).toBe(false);
    expect(byId.get("offsite_backup")?.ok).toBe(true);
    expect(byId.get("csp_mode")?.ok).toBe(true);
    expect(byId.get("csp_mode")?.detail).toContain("report-only");

    // Current values of launch switches are always reported.
    expect(report.switches["auth.signupMode"]).toBe("listed");
    expect(report.switches["children.schoolConsentEnabled"]).toBe(false);
    expect(report.switches["children.individualEnabled"]).toBe(false);
    expect(report.switches["sms.enabled"]).toBe(false);
    expect(report.switches["contact.formEnabled"]).toBe(false);
    expect(report.switches).not.toHaveProperty("contact.route");
    expect(report.switches["donations.enabled"]).toBe(false);
    expect(report.switches["auctions.enabled"]).toBe(false);
    expect(report.switches["OFFSITE_COPY_ENABLED"]).toBe(false);
    expect(report.switches["SANDBOX_CLAMAV_AUTO_REFRESH"]).toBe(false);
    expect(report.switches["CSP_MODE"]).toBe("report-only");
    expect(report.switches["RESEND_EMAIL_SCOPE"]).toBe("donations");
    expect(report.switches["RESEND_FROM"]).toBe("default");
    expect(report.switches["emailSenderReady"]).toBe(false);

    const text = formatLaunchCheckReport(report);
    expect(text).toContain("Launch blockers remain");
    expect(text).toContain("auth.signupMode");
    expect(text).toContain("contact.formEnabled");
    expect(text).toContain("missing");
  });

  it("reports contact.formEnabled from the stored setting row instead of a hardcoded closed label", async () => {
    const h = await createHarness();
    await h.db.insert(setting).values({
      key: "contact.formEnabled",
      value: true,
      updatedAt: h.clock.now(),
    });

    const report = await runLaunchCheck({
      db: h.db,
      env: {},
      now: h.clock.now(),
    });

    expect(report.switches["contact.formEnabled"]).toBe(true);
    expect(report.switches).not.toHaveProperty("contact.route");
  });

  it("reports a clean pass on a fully set-up fake database and executes read-only SELECT queries only", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const report = await h.db.transaction(async (tx) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      return runLaunchCheck({
        db: tx,
        env: FULL_FAKE_ENV,
        now: h.clock.now(),
      });
    });

    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.switches["RESEND_EMAIL_SCOPE"]).toBe("donations");
    expect(report.switches["RESEND_FROM"]).toBe("default");
    expect(report.switches["emailSenderReady"]).toBe(false);
    expect(report.switches["FILE_PROCESSING"]).toBe("scan,images");
    expect(report.switches["PUBLIC_ASSET_BASE_URL"]).toBe("unset");
    expect(report.switches["fileCapabilities.uploads"]).toBe(true);
    expect(report.switches["fileCapabilities.pictures"]).toBe(true);
    expect(report.switches["fileCapabilities.stamping"]).toBe(false);
    expect(report.switches["fileCapabilities.consent_uploads"]).toBe(false);
    expect(report.switches["fileCapabilities.video"]).toBe(false);
    expect(report.switches["fileCapabilities.essay_pdf"]).toBe(false);
    const text = formatLaunchCheckReport(report);
    expect(text).toContain("No launch blockers found");
    expect(text).toContain("RESEND_API_KEY: set");
    expect(text).toContain("RESEND_FROM: default");
    expect(text).toContain("RESEND_EMAIL_SCOPE: donations (default)");
    expect(text).toContain("SANDBOX_CERTIFICATE_SNAPSHOT_ID: set");
    expect(text).toContain("SANDBOX_CLAMAV_SNAPSHOT_ID: set");
    expect(text).toContain("SANDBOX_MEDIA_SNAPSHOT_ID: unset (optional)");
    expect(text).toContain("video / essay_pdf: video=off, essay_pdf=off");
  });

  it("reports SANDBOX_MEDIA_SNAPSHOT_ID readiness and gates video and essay_pdf in launch-check", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    // Missing SANDBOX_MEDIA_SNAPSHOT_ID blocks when video or essay_pdf is requested.
    const missingSnapshot = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        FILE_PROCESSING: "scan,video,essay_pdf",
      },
      now: h.clock.now(),
    });
    expect(missingSnapshot.ok).toBe(false);
    expect(
      missingSnapshot.checks.find((c) => c.id === "sandbox_snapshots")?.ok
    ).toBe(false);
    expect(
      missingSnapshot.checks.find((c) => c.id === "sandbox_snapshots")?.detail
    ).toContain("SANDBOX_MEDIA_SNAPSHOT_ID: missing");
    expect(
      missingSnapshot.checks.find((c) => c.id === "file_processing")?.ok
    ).toBe(false);
    expect(missingSnapshot.switches["fileCapabilities.video"]).toBe(false);
    expect(missingSnapshot.switches["fileCapabilities.essay_pdf"]).toBe(false);

    // Invalid SANDBOX_MEDIA_SNAPSHOT_ID blocks without echoing the bad value.
    const invalidSnapshot = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        SANDBOX_MEDIA_SNAPSHOT_ID: "bad_media_snap_secret_999",
      },
      now: h.clock.now(),
    });
    expect(invalidSnapshot.ok).toBe(false);
    expect(
      invalidSnapshot.checks.find((c) => c.id === "sandbox_snapshots")?.detail
    ).toContain("SANDBOX_MEDIA_SNAPSHOT_ID: invalid");
    expect(formatLaunchCheckReport(invalidSnapshot)).not.toContain(
      "bad_media_snap_secret_999"
    );

    // Enabling video + essay_pdf with SANDBOX_MEDIA_SNAPSHOT_ID passes and activates both capabilities.
    const enabled = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        FILE_PROCESSING: "scan,images,stamping,consent_uploads,video,essay_pdf",
        SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_ready_12345",
      },
      now: h.clock.now(),
    });
    expect(enabled.ok).toBe(true);
    expect(enabled.switches["fileCapabilities.video"]).toBe(true);
    expect(enabled.switches["fileCapabilities.essay_pdf"]).toBe(true);
    const enabledText = formatLaunchCheckReport(enabled);
    expect(enabledText).toContain("SANDBOX_MEDIA_SNAPSHOT_ID: set");
    expect(enabledText).toContain("video / essay_pdf: video=on, essay_pdf=on");
    expect(enabledText).not.toContain("snap_media_ready_12345");
  });

  it("validates FILE_PROCESSING steps, dependency invariants, and PUBLIC_ASSET_BASE_URL without echoing invalid values", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const active = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        FILE_PROCESSING: "scan,images,stamping,consent_uploads",
        PUBLIC_ASSET_BASE_URL: "https://assets.friendsofanimals.example/",
      },
      now: h.clock.now(),
    });
    expect(active.ok).toBe(true);
    expect(active.switches["FILE_PROCESSING"]).toBe(
      "scan,images,stamping,consent_uploads"
    );
    expect(active.switches["PUBLIC_ASSET_BASE_URL"]).toBe("set");
    expect(active.switches["fileCapabilities.uploads"]).toBe(true);
    expect(active.switches["fileCapabilities.pictures"]).toBe(true);
    expect(active.switches["fileCapabilities.stamping"]).toBe(true);
    expect(active.switches["fileCapabilities.consent_uploads"]).toBe(true);
    expect(active.switches["fileCapabilities.video"]).toBe(false);
    expect(active.switches["fileCapabilities.essay_pdf"]).toBe(false);

    const badStep = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        FILE_PROCESSING: "scan,secret_bad_step_token",
        PUBLIC_ASSET_BASE_URL: "http://secret-invalid-asset-host.example/path",
      },
      now: h.clock.now(),
    });
    expect(badStep.ok).toBe(false);
    const badCheck = badStep.checks.find((c) => c.id === "file_processing");
    expect(badCheck?.ok).toBe(false);
    expect(badCheck?.detail).toContain("unknown step");
    expect(badCheck?.detail).toContain("PUBLIC_ASSET_BASE_URL");
    expect(badStep.switches["FILE_PROCESSING"]).toBe("invalid");
    expect(badStep.switches["PUBLIC_ASSET_BASE_URL"]).toBe("invalid");
    const badText = formatLaunchCheckReport(badStep);
    expect(badText).not.toContain("secret_bad_step_token");
    expect(badText).not.toContain("secret-invalid-asset-host.example");

    const badDeps = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        FILE_PROCESSING: "scan,stamping",
      },
      now: h.clock.now(),
    });
    expect(badDeps.ok).toBe(false);
    expect(
      badDeps.checks.find((c) => c.id === "file_processing")?.detail
    ).toContain("stamping requires scan and images");
    expect(badDeps.switches["fileCapabilities.stamping"]).toBe(false);

    const paddedUrl = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        PUBLIC_ASSET_BASE_URL: "   ",
      },
      now: h.clock.now(),
    });
    expect(paddedUrl.ok).toBe(false);
    expect(paddedUrl.switches["PUBLIC_ASSET_BASE_URL"]).toBe("invalid");
    expect(
      paddedUrl.checks.find((c) => c.id === "file_processing")?.detail
    ).toContain("PUBLIC_ASSET_BASE_URL must be an https:// URL");
  });

  it("reports RESEND_EMAIL_SCOPE and RESEND_FROM readiness and blocks invalid values without echoing them", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const active = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        RESEND_FROM: "Friends of Animals <contests-custom@example.com>",
        RESEND_EMAIL_SCOPE: "contests",
      },
      now: h.clock.now(),
    });
    expect(active.ok).toBe(true);
    expect(active.switches["RESEND_EMAIL_SCOPE"]).toBe("contests");
    expect(active.switches["RESEND_FROM"]).toBe("custom");
    expect(active.switches["emailSenderReady"]).toBe(true);
    const activeEmail = active.checks.find((c) => c.id === "email_provider");
    expect(activeEmail?.detail).toContain("scope=contests");
    expect(activeEmail?.detail).toContain("from=custom");
    expect(formatLaunchCheckReport(active)).not.toContain(
      "contests-custom@example.com"
    );

    const bad = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        RESEND_FROM: "Bad\r\nHeader <leaked-from@example.com>",
        RESEND_EMAIL_SCOPE: "secret_bad_scope_value",
      },
      now: h.clock.now(),
    });
    expect(bad.ok).toBe(false);
    const badEmail = bad.checks.find((c) => c.id === "email_provider");
    expect(badEmail?.ok).toBe(false);
    expect(badEmail?.detail).toContain("RESEND_FROM: invalid");
    expect(badEmail?.detail).toContain("RESEND_EMAIL_SCOPE: invalid");
    expect(bad.switches["emailSenderReady"]).toBe(false);
    const badText = formatLaunchCheckReport(bad);
    expect(badText).not.toContain("leaked-from@example.com");
    expect(badText).not.toContain("secret_bad_scope_value");

    const padded = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        RESEND_EMAIL_SCOPE: " contests ",
      },
      now: h.clock.now(),
    });
    expect(padded.ok).toBe(false);
    expect(
      padded.checks.find((c) => c.id === "email_provider")?.detail
    ).toContain("RESEND_EMAIL_SCOPE: invalid");
    expect(padded.switches["emailSenderReady"]).toBe(false);
  });

  it("flags published or upcoming contests missing a fee row, accepts 0 paise, and ignores drafts", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    const now = h.clock.now();

    // Draft without fees does not block.
    await h.db.insert(competition).values({
      id: uuidv7(now),
      code: "DRFT27",
      slug: "draft-2027",
      name: "Draft Contest 2027",
      participation: "both",
      status: "draft",
      createdAt: now,
      updatedAt: now,
    });

    // Published contest missing individual fee blocks.
    const missingFeeCompId = uuidv7(now);
    await h.db.insert(competition).values({
      id: missingFeeCompId,
      code: "SOLO27",
      slug: "solo-2027",
      name: "Solo Contest 2027",
      participation: "both",
      status: "registration_open",
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await h.db.insert(competitionFee).values({
      competitionId: missingFeeCompId,
      route: "institution",
      amountMinor: 5000n,
      currency: "INR",
      updatedAt: now,
    });

    const failing = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(failing.ok).toBe(false);
    const feeCheck = failing.checks.find((c) => c.id === "competition_fees");
    expect(feeCheck?.ok).toBe(false);
    expect(feeCheck?.detail).toContain("SOLO27");
    expect(feeCheck?.detail).toContain("individual");
    expect(feeCheck?.detail).not.toContain("DRFT27");

    // Adding a 0n (free) row clears the blocker.
    await h.db.insert(competitionFee).values({
      competitionId: missingFeeCompId,
      route: "individual",
      amountMinor: 0n,
      currency: "INR",
      updatedAt: now,
    });

    const passing = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(passing.ok).toBe(true);
  });

  it("blocks when OFFSITE_COPY_ENABLED=true without credentials and passes when credentials are complete", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const missingCreds = await runLaunchCheck({
      db: h.db,
      env: { ...FULL_FAKE_ENV, OFFSITE_COPY_ENABLED: "true" },
      now: h.clock.now(),
    });
    expect(missingCreds.ok).toBe(false);
    expect(missingCreds.checks.find((c) => c.id === "offsite_backup")?.ok).toBe(
      false
    );

    const completeCreds = await runLaunchCheck({
      db: h.db,
      env: FULL_OFFSITE_ENV,
      now: h.clock.now(),
    });
    expect(completeCreds.ok).toBe(true);
    expect(
      completeCreds.checks.find((c) => c.id === "offsite_backup")?.detail
    ).toContain("on");
  });

  it("accepts a fresh clamav_snapshot DB pointer when SANDBOX_CLAMAV_SNAPSHOT_ID env is omitted", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    const now = h.clock.now();

    await h.db.insert(clamavSnapshot).values({
      region: "sin1",
      snapshotId: "snap_clamav_db_fresh_999",
      refreshedAt: now,
      expiresAt: new Date(now.getTime() + 72 * 60 * 60 * 1000),
      updatedAt: now,
    });

    const { SANDBOX_CLAMAV_SNAPSHOT_ID: _, ...envWithoutStaticClamav } =
      FULL_FAKE_ENV;
    const report = await runLaunchCheck({
      db: h.db,
      env: envWithoutStaticClamav,
      now,
    });
    expect(report.ok).toBe(true);
    const text = formatLaunchCheckReport(report);
    expect(text).not.toContain("snap_clamav_db_fresh_999");
  });

  it("blocks while artwork can't be uploaded, unless every contest takes only typed essays", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const off = await checkOf(h, "file_processing", {
      ...FULL_FAKE_ENV,
      FILE_PROCESSING: "",
    });
    expect(off.ok).toBe(false);
    expect(off.detail).toContain("FILE_PROCESSING=scan,images");
    const scanOnly = await checkOf(h, "file_processing", {
      ...FULL_FAKE_ENV,
      FILE_PROCESSING: "scan",
    });
    expect(scanOnly.ok).toBe(false);
    const { R2_MEDIA_ACCESS_KEY_ID: _, ...noMediaKey } = FULL_FAKE_ENV;
    const unscanned = await checkOf(h, "file_processing", noMediaKey);
    expect(unscanned.ok).toBe(false);
    expect(unscanned.detail).toContain("R2_MEDIA_ACCESS_KEY_ID");

    await h.db.update(competition).set({ disciplines: ["essay"] });
    const essays = await checkOf(h, "file_processing", {
      ...FULL_FAKE_ENV,
      FILE_PROCESSING: "",
    });
    expect(essays.ok).toBe(true);
    expect(essays.line).toContain("[WARN]");
    expect(essays.detail).toContain("typed essays");
  });

  it("asks for the originals address and SMS template ids only when something needs them", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    await storeSetting(h, "org.foaFacilityAddress", "");
    await h.db.update(messageTemplate).set({ dltTemplateId: null });

    const needed = await checkOf(h, "facility_address");
    expect(needed.ok).toBe(false);
    expect(needed.detail).toContain("PAWS27");
    await h.db.update(competition).set({ physicalArtwork: "not_required" });
    const unneeded = await checkOf(h, "facility_address");
    expect(unneeded.ok).toBe(true);
    expect(unneeded.line).toContain("[WARN]");

    const smsOff = await checkOf(h, "sms_dlt_templates");
    expect(smsOff.ok).toBe(true);
    expect(smsOff.line).toContain("[WARN]");
    expect(smsOff.detail).toContain("sms.enabled is off");
    await storeSetting(h, "sms.enabled", true);
    const smsOn = await checkOf(h, "sms_dlt_templates");
    expect(smsOn.ok).toBe(false);
    expect(smsOn.detail).toContain("MSG91_AUTH_KEY");
  });

  it("says sign-up is really closed until the documents and the sign-off exist", async () => {
    const h = await createHarness();
    await storeSetting(h, "auth.signupMode", "open");

    const closed = await checkOf(h, "signup");
    expect(closed.ok).toBe(false);
    expect(closed.detail).toBe(
      'really closed (auth.signupMode is "open"); opening needs a sign-off issue and published Terms and Privacy'
    );

    await seedLaunchReadyDatabase(h);
    expect((await checkOf(h, "signup")).detail).toBe(
      "only invited people on the allowlist"
    );
    await storeSetting(h, "auth.signupMode", "open", 12);
    expect((await checkOf(h, "signup")).detail).toBe("open to everyone");
  });

  it("tells a children's switch that is off from one that is on but doesn't work", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    const working = await checkOf(h, "child_routes");
    expect(working.line).toContain("[OK  ]");
    expect(working.items).toEqual([
      { name: "children.schoolConsentEnabled", status: "on" },
      {
        name: "children.individualEnabled",
        status: "off; needs a sign-off issue and its consent documents",
      },
    ]);

    await storeSetting(h, "children.schoolConsentEnabled", true);
    const unsigned = await checkOf(h, "child_routes");
    expect(unsigned.ok).toBe(false);
    expect(unsigned.items?.[0]?.status).toBe(
      "switched on but really off; needs a sign-off issue"
    );

    await storeSetting(h, "children.schoolConsentEnabled", false);
    const off = await checkOf(h, "child_routes");
    expect(off.ok).toBe(true);
    expect(off.line).toContain("[WARN]");
  });

  it("wants the contest documents, and two people to release results", async () => {
    const h = await createHarness();
    const admin = await h.seed.superAdmin();
    await h.db.insert(consentDocument).values({
      id: uuidv7(h.clock.now()),
      purpose: "privacy_notice",
      version: 1,
      title: "Privacy",
      body: legalBody("Synthetic text."),
      publishedAt: h.clock.now(),
    });
    expect((await checkOf(h, "consent_documents")).detail).toBe(
      "not published: competition_terms, participation, school_participation_declaration"
    );

    const manager = {
      role: "competition_manager",
      scope: { type: "global" },
    } as const;
    await h.seed.grant(admin, manager);
    const alone = await checkOf(h, "results_staff");
    expect(alone.ok).toBe(false);
    expect(alone.detail).toContain("second staff account");
    await h.seed.grant(await h.seed.member(), manager);
    expect((await checkOf(h, "results_staff")).ok).toBe(true);
  });

  it("says who the helper is open to and what everyone still waits for", async () => {
    const h = await createHarness();
    const off = await checkOf(h, "helper");
    expect(off.line).toContain("[OK  ]");
    expect(off.detail).toBe(
      "off; before everyone, next: a sign-off issue, published Terms and Privacy"
    );

    await seedLaunchReadyDatabase(h);
    await storeSetting(h, "assistant.access", "everyone", 14);
    const waiting = await checkOf(h, "helper");
    expect(waiting.line).toContain("[WARN]");
    expect(waiting.detail).toBe(
      "really staff, though set to everyone; before everyone, next: a Privacy section whose heading ends in {#helper}"
    );
    expect(waiting.items).toContainEqual({
      name: "assistant.monthlyBudgetDollars",
      status: "50",
    });
  });

  it("works before the release's migration, and blocks a switch that needs it", async () => {
    const h = await createHarness();
    await h.db.execute(
      sql`drop table assistant_chat, assistant_usage, assistant_topic_day, account_suspension`
    );
    const before = await checkOf(h, "release_tables");
    expect(before.ok).toBe(true);
    expect(before.line).toContain("[WARN]");
    expect((await checkOf(h, "helper")).detail).toContain(
      "the database update"
    );

    await storeSetting(h, "accounts.suspensionEnabled", true);
    const broken = await checkOf(h, "release_tables");
    expect(broken.ok).toBe(false);
    expect(broken.detail).toContain("accounts.suspensionEnabled");
  });

  it("never prints secret values in the formatted report", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);

    const secretEnv: Record<string, string> = {
      ...FULL_OFFSITE_ENV,
      SANDBOX_MEDIA_SNAPSHOT_ID: "snap_media_secret_98765",
      RESEND_FROM: "Friends of Animals <secret-from-addr@example.com>",
      RESEND_EMAIL_SCOPE: "contests",
      DATABASE_URL:
        "postgres://foa_app:super_secret_db_pw_777@127.0.0.1:5432/foa",
      DIRECT_URL:
        "postgres://foa_migrator:super_secret_direct_pw_888@127.0.0.1:5432/foa",
      MSG91_AUTH_KEY: "msg91_secret_auth_key_555",
      MSG91_OTP_TEMPLATE_ID: "msg91_otp_tpl_secret_666",
      MSG91_COORDINATOR_INVITATION_TEMPLATE_ID: "msg91_coord_tpl_secret_777",
      WORKOS_API_KEY: "sk_live_workos_secret_999",
      AI_GATEWAY_API_KEY: "gateway_secret_888",
      PARALLEL_API_KEY: "parallel_secret_777",
    };

    const report = await runLaunchCheck({
      db: h.db,
      env: secretEnv,
      now: h.clock.now(),
    });
    const output = formatLaunchCheckReport(report);

    const forbiddenValues = [
      secretEnv.RESEND_API_KEY!,
      secretEnv.RESEND_REPLY_TO!,
      secretEnv.RESEND_FROM!,
      "secret-from-addr@example.com",
      secretEnv.SANDBOX_CERTIFICATE_SNAPSHOT_ID!,
      secretEnv.SANDBOX_CLAMAV_SNAPSHOT_ID!,
      secretEnv.SANDBOX_MEDIA_SNAPSHOT_ID!,
      secretEnv.OFFSITE_R2_ACCESS_KEY_ID!,
      secretEnv.OFFSITE_R2_SECRET_ACCESS_KEY!,
      secretEnv.B2_KEY_ID!,
      secretEnv.B2_APPLICATION_KEY!,
      ...Object.values(R2_ENV),
      secretEnv.AI_GATEWAY_API_KEY!,
      secretEnv.PARALLEL_API_KEY!,
      secretEnv.MSG91_AUTH_KEY!,
      secretEnv.MSG91_OTP_TEMPLATE_ID!,
      secretEnv.MSG91_COORDINATOR_INVITATION_TEMPLATE_ID!,
      "super_secret_db_pw_777",
      "super_secret_direct_pw_888",
      "sk_live_workos_secret_999",
    ];
    for (const secret of forbiddenValues) {
      expect(output).not.toContain(secret);
    }
  });
});

describe("scripts/launch-check.ts CLI", () => {
  async function runCli(
    args: string[],
    env: Record<string, string | undefined>
  ): Promise<{ code: number | null; output: string }> {
    const cli = spawn(process.execPath, [TSX, SCRIPT, ...args], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        ...env,
      },
    });
    onTestFinished(() => {
      cli.kill();
    });
    let output = "";
    cli.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    cli.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    const [code] = (await once(cli, "close")) as [number | null];
    return { code, output };
  }

  it("refuses unexpected command-line arguments without echoing them", async () => {
    const result = await runCli(["--secret", "never-echo-this-arg"], {
      DATABASE_URL: "postgres://foa:pw@127.0.0.1:1/foa",
    });
    expect(result.code).toBe(2);
    expect(result.output).not.toContain("never-echo-this-arg");
  });

  it("exits non-zero with a clean message when DATABASE_URL is missing or invalid without printing it", async () => {
    const result = await runCli([], {
      DATABASE_URL: "not-a-secret-url-token-xyz",
      DIRECT_URL: "",
    });
    expect(result.code).toBe(2);
    expect(result.output).toContain("DATABASE_URL");
    expect(result.output).not.toContain("not-a-secret-url-token-xyz");
  });
});
