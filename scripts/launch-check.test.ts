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
  messageTemplate,
  setting,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import type { LegalReviewPage } from "@/server/modules/cms/domain/legal-review";
import { publishNextVersion } from "@/server/modules/consent/testing";
import { createHarness, type Harness } from "@/test/harness";

import { formatLaunchCheckReport, runLaunchCheck } from "./launch-check-report";

const SCRIPT = fileURLToPath(new URL("./launch-check.ts", import.meta.url));
const TSX = createRequire(import.meta.url).resolve("tsx/cli");

const FULL_FAKE_ENV: Record<string, string> = {
  APP_ENV: "production",
  RESEND_API_KEY: "re_fake_secret_token_9f8e7d6c5b4a",
  RESEND_REPLY_TO: "reply-secret-addr@example.com",
  SANDBOX_REGION: "sin1",
  SANDBOX_CERTIFICATE_SNAPSHOT_ID: "snap_cert_fake_12345",
  SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_clamav_fake_67890",
  SANDBOX_CLAMAV_AUTO_REFRESH: "false",
  OFFSITE_COPY_ENABLED: "false",
  CSP_MODE: "report-only",
  FILE_PROCESSING: "",
};

const FULL_OFFSITE_ENV: Record<string, string> = {
  ...FULL_FAKE_ENV,
  OFFSITE_COPY_ENABLED: "true",
  OFFSITE_SOURCE_BUCKETS: "foa-private-prod,foa-public-prod",
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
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
  for (const [key, value] of orgSettings) {
    await h.db
      .insert(setting)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: setting.key,
        set: { value, updatedAt: now },
      });
  }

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
    expect(byId.get("facility_address")?.ok).toBe(false);
    expect(byId.get("facility_address")?.detail).toContain("missing");
    expect(byId.get("sms_dlt_templates")?.ok).toBe(true);
    expect(byId.get("sms_dlt_templates")?.detail).toContain(
      "sms.enabled=false (non-blocking)"
    );
    expect(byId.get("sms_dlt_templates")?.detail).toContain("missing DLT ID");
    expect(byId.get("sms_dlt_templates")?.detail).toContain(
      "required before enabling sms.enabled"
    );
    expect(byId.get("email_provider")?.ok).toBe(false);
    expect(byId.get("sandbox_snapshots")?.ok).toBe(false);
    expect(byId.get("offsite_backup")?.ok).toBe(true);
    expect(byId.get("csp_mode")?.ok).toBe(true);
    expect(byId.get("csp_mode")?.detail).toContain("report-only");

    // Current values of launch switches are always reported.
    expect(report.switches["auth.signupMode"]).toBe("listed");
    expect(report.switches["auth.signupMode.effective"]).toBe("closed");
    expect(report.switches["children.schoolConsentEnabled"]).toBe(false);
    expect(report.switches["children.schoolConsentEnabled.effective"]).toBe(
      false
    );
    expect(report.switches["children.individualEnabled"]).toBe(false);
    expect(report.switches["children.individualEnabled.effective"]).toBe(false);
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

  it("blocks missing SMS DLT IDs and MSG91_AUTH_KEY when sms.enabled is true", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    const now = h.clock.now();

    await h.db
      .insert(setting)
      .values({ key: "sms.enabled", value: true, updatedAt: now })
      .onConflictDoUpdate({
        target: setting.key,
        set: { value: true, updatedAt: now },
      });

    // Missing MSG91_AUTH_KEY blocks when sms.enabled=true.
    const missingKey = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(missingKey.ok).toBe(false);
    expect(
      missingKey.checks.find((c) => c.id === "sms_dlt_templates")?.ok
    ).toBe(false);
    expect(
      missingKey.checks.find((c) => c.id === "sms_dlt_templates")?.detail
    ).toContain("MSG91_AUTH_KEY is missing");

    // Clear one DLT template ID while MSG91_AUTH_KEY is set: still blocks.
    const [smsRow] = await h.db
      .select({ id: messageTemplate.id })
      .from(messageTemplate)
      .where(eq(messageTemplate.channel, "sms"))
      .limit(1);
    if (!smsRow) throw new Error("Expected at least one seeded SMS template");
    await h.db
      .update(messageTemplate)
      .set({ dltTemplateId: null })
      .where(eq(messageTemplate.id, smsRow.id));

    const missingDlt = await runLaunchCheck({
      db: h.db,
      env: { ...FULL_FAKE_ENV, MSG91_AUTH_KEY: "msg91_fake_key_for_test" },
      now,
    });
    expect(missingDlt.ok).toBe(false);
    expect(
      missingDlt.checks.find((c) => c.id === "sms_dlt_templates")?.ok
    ).toBe(false);
    expect(
      missingDlt.checks.find((c) => c.id === "sms_dlt_templates")?.detail
    ).toContain("missing DLT ID");

    // Restore DLT ID with MSG91_AUTH_KEY set: passes.
    await h.db
      .update(messageTemplate)
      .set({ dltTemplateId: "1707169000000099999" })
      .where(eq(messageTemplate.id, smsRow.id));

    const passing = await runLaunchCheck({
      db: h.db,
      env: { ...FULL_FAKE_ENV, MSG91_AUTH_KEY: "msg91_fake_key_for_test" },
      now,
    });
    expect(passing.ok).toBe(true);
    expect(passing.checks.find((c) => c.id === "sms_dlt_templates")?.ok).toBe(
      true
    );
  });

  it("reports effective production states for signupMode and schoolConsentEnabled", async () => {
    const h = await createHarness();
    await seedLaunchReadyDatabase(h);
    const now = h.clock.now();

    // Stored true/listed without signOffIssue remain effectively closed/false.
    await h.db
      .insert(setting)
      .values({
        key: "auth.signupMode",
        value: "listed",
        signOffIssue: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: setting.key,
        set: { value: "listed", signOffIssue: null, updatedAt: now },
      });
    await h.db
      .insert(setting)
      .values({
        key: "children.schoolConsentEnabled",
        value: true,
        signOffIssue: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: setting.key,
        set: { value: true, signOffIssue: null, updatedAt: now },
      });

    const unsigned = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(unsigned.switches["auth.signupMode"]).toBe("listed");
    expect(unsigned.switches["auth.signupMode.effective"]).toBe("closed");
    expect(unsigned.switches["children.schoolConsentEnabled"]).toBe(true);
    expect(unsigned.switches["children.schoolConsentEnabled.effective"]).toBe(
      false
    );

    // Adding signOffIssue activates auth.signupMode (legal_privacy & legal_terms published),
    // but schoolConsentEnabled stays false until school_participation_declaration is published.
    await h.db
      .update(setting)
      .set({ signOffIssue: 42, updatedAt: now })
      .where(eq(setting.key, "auth.signupMode"));
    await h.db
      .update(setting)
      .set({ signOffIssue: 42, updatedAt: now })
      .where(eq(setting.key, "children.schoolConsentEnabled"));

    const missingSchoolDoc = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(missingSchoolDoc.switches["auth.signupMode.effective"]).toBe(
      "listed"
    );
    expect(
      missingSchoolDoc.switches["children.schoolConsentEnabled.effective"]
    ).toBe(false);

    // Publishing school_participation_declaration makes schoolConsentEnabled effective.
    await publishNextVersion(h, "school_participation_declaration");
    const ready = await runLaunchCheck({
      db: h.db,
      env: FULL_FAKE_ENV,
      now,
    });
    expect(ready.switches["auth.signupMode.effective"]).toBe("listed");
    expect(ready.switches["children.schoolConsentEnabled.effective"]).toBe(
      true
    );
    expect(ready.switches["children.individualEnabled.effective"]).toBe(false);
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
    expect(report.switches["FILE_PROCESSING"]).toBe("off");
    expect(report.switches["PUBLIC_ASSET_BASE_URL"]).toBe("unset");
    expect(report.switches["fileCapabilities.uploads"]).toBe(false);
    expect(report.switches["fileCapabilities.pictures"]).toBe(false);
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

    const webR2 = {
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_BUCKET: "foa-files-prod",
      R2_WEB_ACCESS_KEY_ID: "web_key_never_print",
      R2_WEB_SECRET_ACCESS_KEY: "web_secret_never_print",
    };

    // Missing SANDBOX_MEDIA_SNAPSHOT_ID blocks when video or essay_pdf is requested.
    const missingSnapshot = await runLaunchCheck({
      db: h.db,
      env: {
        ...FULL_FAKE_ENV,
        ...webR2,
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
        ...webR2,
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
        R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
        R2_BUCKET: "foa-files-prod",
        R2_WEB_ACCESS_KEY_ID: "web_key_never_print",
        R2_WEB_SECRET_ACCESS_KEY: "web_secret_never_print",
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
      secretEnv.R2_ACCOUNT_ID!,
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
