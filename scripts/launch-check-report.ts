// Read-only production launch-readiness report. Runs SELECT queries only and
// checks environment presence without ever returning or printing secret values.
//
// Loads under plain Node (tsx scripts/launch-check.ts): relative imports only,
// no "server-only".

import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import refundsMessages from "../messages/en-IN/refunds.json";
import {
  FILE_PROCESSING_STEPS,
  STORAGE_KEYS,
  fileProcessingDependencyErrors,
  type FileProcessingStep,
} from "../src/env.schema";
import { CSP_MODES, cspMode, type CspMode } from "../src/lib/csp";
import type { AppDb } from "../src/server/db/app-db";
import {
  competition,
  competitionFee,
  consentDocument,
  legalReview,
  messageTemplate,
  setting,
  userRole,
} from "../src/server/db/schema";
import {
  hasPublishedSignupDocuments,
  signupAccessMode,
} from "../src/server/identity/signup-eligibility";
import { SIGNUP_MODE_KEY } from "../src/server/identity/signup-mode";
import { ASSISTANT_ACCESS_KEY } from "../src/server/modules/assistant/access";
import {
  everyoneProblem,
  openAccess,
  type AssistantReadinessProblem,
} from "../src/server/modules/assistant/readiness";
import { hasAssistantTables } from "../src/server/modules/assistant/tables";
import {
  LEGAL_REVIEW_PAGES,
  legalReviewDocument,
  revisionRef,
  textRef,
  type LegalReviewPage,
} from "../src/server/modules/cms/domain/legal-review";
import {
  missingOrgFacts,
  orgFactsFrom,
  type TaxFacts,
} from "../src/server/modules/cms/domain/org-facts";
import { factsKind } from "../src/server/modules/cms/kinds/facts";
import { revisionBodyOf } from "../src/server/modules/cms/repository";
import { offeredRoutes } from "../src/server/modules/competitions/domain/fees";
import { REQUIRED_DOCUMENT_PURPOSES } from "../src/server/modules/competitions/domain/publish-rules";
import {
  childRouteActive,
  childRouteDocumentsPublished,
} from "../src/server/modules/consent/child-route-settings";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "../src/server/modules/consent/domain/child-route-settings";
import {
  isClamavAutoRefreshEnabled,
  readClamavRefreshSettings,
  resolveClamavSnapshot,
} from "../src/server/modules/files/clamav-refresh";
import {
  fileCapabilities,
  type FileCapability,
} from "../src/server/modules/files/domain/capabilities";
import {
  isOffsiteCopyEnabled,
  readOffsiteSettings,
} from "../src/server/modules/offsite-copy/config";
import type { SettingKey } from "../src/server/modules/settings/catalogue";
import { resolveSetting } from "../src/server/modules/settings/values";
import {
  DEFAULT_RESEND_EMAIL_SCOPE,
  PRODUCTION_EMAIL_TEMPLATES,
  RESEND_EMAIL_SCOPES,
  emailSenderReady,
  isValidResendFrom,
  type ResendEmailScope,
} from "../src/server/ports/email-sender-for";
import {
  SANDBOX_REGIONS,
  type SandboxRegion,
} from "../src/server/ports/sandbox-runner";

type Env = Record<string, string | undefined>;

export type PresenceStatus = "set" | "missing" | "invalid";

export type LaunchCheckItem = {
  id:
    | "legal_reviews"
    | "consent_documents"
    | "signup"
    | "child_routes"
    | "results_staff"
    | "site_facts"
    | "facility_address"
    | "competition_fees"
    | "sms_dlt_templates"
    | "email_provider"
    | "sandbox_snapshots"
    | "file_processing"
    | "offsite_backup"
    | "csp_mode"
    | "release_tables"
    | "helper";
  label: string;
  /** False blocks the launch. */
  ok: boolean;
  /** Passes, but the owner should read why. */
  warning?: boolean;
  detail: string;
  items?: ReadonlyArray<{ name: string; status: string }>;
};

export type LaunchCheckReport = {
  ok: boolean;
  blockers: number;
  checks: LaunchCheckItem[];
  switches: Record<string, string | boolean>;
};

const ACTIVE_COMPETITION_STATUSES = [
  "published",
  "registration_open",
  "registration_closed",
  "school_judging",
  "foa_judging",
] as const;

const SNAPSHOT_ID_RE = /^snap_[a-zA-Z0-9_-]+$/;
const EMAIL_SCHEMA = z.email();
const HTTPS_URL_SCHEMA = z.url({ protocol: /^https$/ });

const DB_LAUNCH_SWITCH_KEYS: readonly SettingKey[] = [
  "auth.signupMode",
  "auth.emailSignIn",
  "auth.googleSignIn",
  "accounts.suspensionEnabled",
  "assistant.access",
  "children.schoolConsentEnabled",
  "children.individualEnabled",
  "sms.enabled",
  "contact.formEnabled",
  "invitations.enabled",
  "volunteers.applicationsOpen",
  "surveys.enabled",
  "clubs.enabled",
  "auctions.enabled",
  "donations.enabled",
  "donations.recurringEnabled",
  "privacy.erasureEnabled",
  "retention.enforce",
  "ledger.accountantExport",
  "safeguarding.reportFormApproved",
];

const ALL_CAPABILITIES: readonly FileCapability[] = [
  "uploads",
  "pictures",
  "video",
  "essay_pdf",
  "consent_uploads",
  "stamping",
];

const OFFSITE_ENV_VARS = [
  "OFFSITE_SOURCE_BUCKETS",
  "R2_ACCOUNT_ID",
  "OFFSITE_R2_ACCESS_KEY_ID",
  "OFFSITE_R2_SECRET_ACCESS_KEY",
  "B2_S3_ENDPOINT",
  "B2_REGION",
  "B2_BUCKET",
  "B2_KEY_ID",
  "B2_APPLICATION_KEY",
] as const;

const STORAGE_ENV_VARS = [
  "R2_ACCOUNT_ID",
  "R2_BUCKET",
  ...Object.values(STORAGE_KEYS).flat(),
];

/** The setting rows as stored. */
type StoredSettings = ReadonlyMap<
  string,
  { value: unknown; signOffIssue: number | null }
>;

const REFUNDS_VERSION_REF = textRef(
  createHash("sha256")
    .update(JSON.stringify(refundsMessages))
    .digest("hex")
    .slice(0, 16)
);

function trimmed(env: Env, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function presence(env: Env, key: string): "set" | "missing" {
  return trimmed(env, key) !== undefined ? "set" : "missing";
}

function parseFileProcessingSteps(raw: string | undefined): {
  steps: FileProcessingStep[];
  invalidCount: number;
  dependencyErrors: string[];
} {
  if (!raw || raw.trim() === "") {
    return { steps: [], invalidCount: 0, dependencyErrors: [] };
  }
  const steps: FileProcessingStep[] = [];
  let invalidCount = 0;
  for (const part of new Set(raw.split(",").map((s) => s.trim()))) {
    if ((FILE_PROCESSING_STEPS as readonly string[]).includes(part)) {
      steps.push(part as FileProcessingStep);
    } else {
      invalidCount += 1;
    }
  }
  return {
    steps,
    invalidCount,
    dependencyErrors: fileProcessingDependencyErrors(steps),
  };
}

function legalRevisionRef(revision: { id: string; body: unknown }): string {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(revision.body))
    .digest("hex");
  return revisionRef(revision.id, fingerprint);
}

async function checkLegalReviews(db: AppDb): Promise<LaunchCheckItem> {
  const missing: string[] = [];
  const items: Array<{ name: string; status: string }> = [];

  for (const page of LEGAL_REVIEW_PAGES) {
    const ref = await shownVersionRef(db, page);
    if (ref === null) {
      missing.push(`${page} (not published)`);
      items.push({ name: page, status: "missing (not published)" });
      continue;
    }
    const [active] = await db
      .select({ id: legalReview.id })
      .from(legalReview)
      .where(
        and(
          eq(legalReview.page, page),
          eq(legalReview.versionRef, ref),
          isNull(legalReview.withdrawnAt)
        )
      )
      .orderBy(desc(legalReview.approvedAt))
      .limit(1);

    if (active) {
      items.push({ name: page, status: "set" });
    } else {
      missing.push(page);
      items.push({ name: page, status: "missing" });
    }
  }

  return {
    id: "legal_reviews",
    label: "Legal documents signed off",
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? `all ${LEGAL_REVIEW_PAGES.length} pages signed off`
        : `missing sign-off: ${missing.join(", ")}`,
    items,
  };
}

async function shownVersionRef(
  db: AppDb,
  page: LegalReviewPage
): Promise<string | null> {
  const key = legalReviewDocument(page);
  if (key === null) return REFUNDS_VERSION_REF;
  const published = await revisionBodyOf(db, key, "published");
  return published?.version != null ? legalRevisionRef(published) : null;
}

/** The consent texts a competition pins, and the one schools accept. */
async function checkConsentDocuments(
  db: AppDb,
  competitions: readonly LiveCompetition[]
): Promise<LaunchCheckItem> {
  const rows = await db
    .selectDistinct({ purpose: consentDocument.purpose })
    .from(consentDocument);
  const published = new Set<string>(rows.map(({ purpose }) => purpose));
  const forSchools =
    competitions.length === 0 ||
    competitions.some(({ participation }) => participation !== "individuals");
  const missing = [
    ...REQUIRED_DOCUMENT_PURPOSES,
    ...(forSchools ? ["school_participation_declaration"] : []),
  ].filter((purpose) => !published.has(purpose));
  return {
    id: "consent_documents",
    label: "Consent documents published",
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? "every document a contest needs is published"
        : `not published: ${missing.join(", ")}`,
  };
}

/** What sign-up really does, which is not always what its setting says. */
async function checkSignup(
  db: AppDb,
  stored: StoredSettings,
  now: Date
): Promise<LaunchCheckItem> {
  const mode = resolveSetting(
    SIGNUP_MODE_KEY,
    stored.get(SIGNUP_MODE_KEY),
    "production"
  ).value;
  const real = await signupAccessMode(db, { appEnv: "production", now });
  const missing = [
    ...(stored.get(SIGNUP_MODE_KEY)?.signOffIssue == null
      ? ["a sign-off issue"]
      : []),
    ...((await hasPublishedSignupDocuments(db, now))
      ? []
      : ["published Terms and Privacy"]),
  ];
  const detail = {
    open: "open to everyone",
    listed: "only invited people on the allowlist",
    closed: `really closed (auth.signupMode is "${mode}")${missing.length > 0 ? `; opening needs ${missing.join(" and ")}` : ""}`,
  }[real];
  return { id: "signup", label: "Sign-up", ok: real !== "closed", detail };
}

/** Off waits for its turn; switched on but not working blocks. */
async function checkChildRoutes(
  db: AppDb,
  stored: StoredSettings
): Promise<LaunchCheckItem> {
  const routes = await Promise.all(
    ([SCHOOL_CHILD_ROUTE, INDIVIDUAL_CHILD_ROUTE] as const).map(async (key) => {
      const on = resolveSetting(key, stored.get(key), "production").value;
      const works = await childRouteActive(db, "production", key);
      const missing = [
        ...(stored.get(key)?.signOffIssue ? [] : ["a sign-off issue"]),
        ...((await childRouteDocumentsPublished(db, key))
          ? []
          : ["its consent documents"]),
      ].join(" and ");
      const status = works
        ? "on"
        : `${on ? "switched on but really off" : "off"}; needs ${missing}`;
      return { name: key, on, works, status };
    })
  );
  const [school] = routes;
  return {
    id: "child_routes",
    label: "Children's entries",
    ok: routes.every(({ on, works }) => works || !on),
    warning: !school!.works,
    detail: school!.works
      ? "schools can confirm students"
      : "schools can't confirm students yet",
    items: routes.map(({ name, status }) => ({ name, status })),
  };
}

/** One person prepares a results release and another approves it. */
async function checkResultsStaff(db: AppDb): Promise<LaunchCheckItem> {
  const grants = await db
    .select({ userId: userRole.userId, role: userRole.role })
    .from(userRole)
    .where(
      inArray(userRole.role, [
        "competition_manager",
        "staff_admin",
        "super_admin",
      ])
    );
  const missing = [
    ...(grants.some(({ role }) => role === "competition_manager")
      ? []
      : ["a Competition Manager to prepare them"]),
    ...(new Set(grants.map(({ userId }) => userId)).size > 1
      ? []
      : ["a second staff account to approve them"]),
  ];
  return {
    id: "results_staff",
    label: "Two people to release results",
    ok: missing.length === 0,
    detail:
      missing.length === 0 ? "set" : `results need ${missing.join(" and ")}`,
  };
}

async function checkSiteFacts(
  db: AppDb,
  settingsMap: ReadonlyMap<string, { value: unknown }>
): Promise<LaunchCheckItem> {
  const tax: TaxFacts = {
    legalName: resolveSetting(
      "org.legalName",
      settingsMap.get("org.legalName"),
      "production"
    ).value,
    registrationType: resolveSetting(
      "org.registrationType",
      settingsMap.get("org.registrationType"),
      "production"
    ).value,
    registrationNumber: resolveSetting(
      "org.registrationNumber",
      settingsMap.get("org.registrationNumber"),
      "production"
    ).value,
    pan: resolveSetting("org.pan", settingsMap.get("org.pan"), "production")
      .value,
  };

  const publishedSiteFacts = await revisionBodyOf(
    db,
    "site_facts",
    "published"
  );
  const orgFacts = orgFactsFrom(tax, publishedSiteFacts);
  const missing: string[] = [...missingOrgFacts(orgFacts)];

  const sanitized = publishedSiteFacts
    ? factsKind.sanitize(publishedSiteFacts.body)
    : factsKind.seedBody();
  if ((sanitized.certificateSignatory?.name ?? "").trim() === "") {
    missing.push("certificateSignatoryName");
  }
  if ((sanitized.certificateSignatory?.title ?? "").trim() === "") {
    missing.push("certificateSignatoryTitle");
  }

  return {
    id: "site_facts",
    label: "Organisation & site facts (incl. certificate signatory)",
    ok: publishedSiteFacts !== null && missing.length === 0,
    detail:
      publishedSiteFacts === null
        ? `site_facts not published; missing: ${missing.join(", ")}`
        : missing.length === 0
          ? "complete"
          : `missing: ${missing.join(", ")}`,
  };
}

function checkFacilityAddress(
  settingsMap: ReadonlyMap<string, { value: unknown }>,
  competitions: readonly LiveCompetition[]
): LaunchCheckItem {
  const address = resolveSetting(
    "org.foaFacilityAddress",
    settingsMap.get("org.foaFacilityAddress"),
    "production"
  ).value.trim();
  const isSet = address.length > 0;
  const needing = competitions
    .filter(({ physicalArtwork }) => physicalArtwork !== "not_required")
    .map(({ code }) => code);
  return {
    id: "facility_address",
    label: "org.foaFacilityAddress",
    ok: isSet || needing.length === 0,
    warning: !isSet,
    detail: isSet
      ? "set"
      : needing.length > 0
        ? `missing, and these contests ask for original artwork: ${needing.join(", ")}`
        : "missing; only needed for a contest that asks for original artwork, and none is published",
  };
}

type LiveCompetition = Pick<
  typeof competition.$inferSelect,
  "id" | "code" | "participation" | "disciplines" | "physicalArtwork"
>;

function liveCompetitions(db: AppDb): Promise<LiveCompetition[]> {
  return db
    .select({
      id: competition.id,
      code: competition.code,
      participation: competition.participation,
      disciplines: competition.disciplines,
      physicalArtwork: competition.physicalArtwork,
    })
    .from(competition)
    .where(inArray(competition.status, ACTIVE_COMPETITION_STATUSES))
    .orderBy(asc(competition.code));
}

async function checkCompetitionFees(
  db: AppDb,
  activeCompetitions: readonly LiveCompetition[]
): Promise<LaunchCheckItem> {
  if (activeCompetitions.length === 0) {
    return {
      id: "competition_fees",
      label: "Competition fees (published / upcoming)",
      ok: true,
      detail: "0 published or upcoming contests",
    };
  }

  const feeRows = await db
    .select({
      competitionId: competitionFee.competitionId,
      route: competitionFee.route,
    })
    .from(competitionFee)
    .where(
      inArray(
        competitionFee.competitionId,
        activeCompetitions.map((row) => row.id)
      )
    );

  const routesByCompetition = new Map<string, Set<string>>();
  for (const row of feeRows) {
    const existing = routesByCompetition.get(row.competitionId) ?? new Set();
    existing.add(row.route);
    routesByCompetition.set(row.competitionId, existing);
  }

  const missing: string[] = [];
  for (const row of activeCompetitions) {
    const requiredRoutes = offeredRoutes(row.participation);
    if (requiredRoutes.length === 0) {
      missing.push(`${row.code} (participation unset)`);
      continue;
    }
    const stored = routesByCompetition.get(row.id) ?? new Set<string>();
    const missingRoutes = requiredRoutes.filter((route) => !stored.has(route));
    if (missingRoutes.length > 0) {
      missing.push(`${row.code} (missing ${missingRoutes.join(", ")})`);
    }
  }

  return {
    id: "competition_fees",
    label: "Competition fees (published / upcoming)",
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? `all ${activeCompetitions.length} published/upcoming contest(s) have fee rows`
        : `missing fee rows: ${missing.join("; ")}`,
  };
}

async function checkSmsDltTemplates(
  db: AppDb,
  env: Env,
  smsEnabled: boolean
): Promise<LaunchCheckItem> {
  const rows = await db
    .select({
      key: messageTemplate.key,
      locale: messageTemplate.locale,
      dltTemplateId: messageTemplate.dltTemplateId,
    })
    .from(messageTemplate)
    .where(eq(messageTemplate.channel, "sms"))
    .orderBy(asc(messageTemplate.key), asc(messageTemplate.locale));

  const missingDlt = rows
    .filter((row) => !row.dltTemplateId || row.dltTemplateId.trim() === "")
    .map((row) => row.key);

  const msg91Items = [
    { name: "MSG91_AUTH_KEY", status: presence(env, "MSG91_AUTH_KEY") },
    {
      name: "MSG91_OTP_TEMPLATE_ID",
      status: presence(env, "MSG91_OTP_TEMPLATE_ID"),
    },
    {
      name: "MSG91_COORDINATOR_INVITATION_TEMPLATE_ID",
      status: presence(env, "MSG91_COORDINATOR_INVITATION_TEMPLATE_ID"),
    },
  ];
  const missingProvider = ["MSG91_AUTH_KEY", "MSG91_OTP_TEMPLATE_ID"].filter(
    (name) => presence(env, name) === "missing"
  );
  const templatesReady = rows.length > 0 && missingDlt.length === 0;

  const parts: string[] = [];
  if (rows.length === 0) {
    parts.push("no SMS templates found");
  } else if (missingDlt.length === 0) {
    parts.push(`all ${rows.length} SMS templates have DLT IDs`);
  } else {
    parts.push(
      `${missingDlt.length}/${rows.length} SMS templates missing DLT ID: ${missingDlt.join(", ")}`
    );
  }
  if (!smsEnabled) {
    parts.push("not needed while sms.enabled is off");
  } else if (missingProvider.length > 0) {
    parts.push(
      `sms.enabled is on but ${missingProvider.join(" and ")} missing`
    );
  }

  return {
    id: "sms_dlt_templates",
    label: "SMS DLT template IDs",
    ok: !smsEnabled || (templatesReady && missingProvider.length === 0),
    warning: !templatesReady,
    detail: parts.join("; "),
    items: [
      ...rows.map((row) => ({
        name: `dlt:${row.key}`,
        status:
          row.dltTemplateId && row.dltTemplateId.trim() !== ""
            ? "set"
            : "missing",
      })),
      ...msg91Items,
    ],
  };
}

function checkEmailProvider(env: Env): {
  item: LaunchCheckItem;
  scope: ResendEmailScope;
  hasCustomFrom: boolean;
  ready: boolean;
} {
  const apiKey = trimmed(env, "RESEND_API_KEY");
  const replyTo = trimmed(env, "RESEND_REPLY_TO");
  const rawFrom = env.RESEND_FROM === "" ? undefined : env.RESEND_FROM;
  const rawScope =
    env.RESEND_EMAIL_SCOPE === "" ? undefined : env.RESEND_EMAIL_SCOPE;

  const apiKeyStatus: PresenceStatus = apiKey ? "set" : "missing";
  const replyToStatus: PresenceStatus = !replyTo
    ? "missing"
    : EMAIL_SCHEMA.safeParse(replyTo).success
      ? "set"
      : "invalid";
  const fromStatus: "default" | "set" | "invalid" =
    rawFrom === undefined
      ? "default"
      : isValidResendFrom(rawFrom)
        ? "set"
        : "invalid";

  const scopeValid =
    rawScope === undefined ||
    (RESEND_EMAIL_SCOPES as readonly string[]).includes(rawScope);
  const effectiveScope: ResendEmailScope =
    rawScope !== undefined &&
    (RESEND_EMAIL_SCOPES as readonly string[]).includes(rawScope)
      ? (rawScope as ResendEmailScope)
      : DEFAULT_RESEND_EMAIL_SCOPE;
  const scopeStatus =
    rawScope === undefined
      ? `${DEFAULT_RESEND_EMAIL_SCOPE} (default)`
      : scopeValid
        ? effectiveScope
        : "invalid";

  const ok =
    apiKeyStatus === "set" &&
    replyToStatus === "set" &&
    fromStatus !== "invalid" &&
    scopeValid;
  const problems: string[] = [];
  if (apiKeyStatus !== "set") problems.push(`RESEND_API_KEY: ${apiKeyStatus}`);
  if (replyToStatus !== "set") {
    problems.push(`RESEND_REPLY_TO: ${replyToStatus}`);
  }
  if (fromStatus === "invalid") {
    problems.push("RESEND_FROM: invalid");
  }
  if (!scopeValid) {
    problems.push(
      'RESEND_EMAIL_SCOPE: invalid (must be "donations", "contests", or "all")'
    );
  }

  const ready =
    ok &&
    emailSenderReady("production", {
      apiKey,
      replyTo,
      from: fromStatus === "set" ? rawFrom : undefined,
      scope: effectiveScope,
    });

  return {
    scope: effectiveScope,
    hasCustomFrom: fromStatus === "set",
    ready,
    item: {
      id: "email_provider",
      label: "Email provider environment (Resend)",
      ok,
      warning: !ready,
      detail: ok
        ? `set (scope=${effectiveScope}, from=${fromStatus === "set" ? "custom" : "default"})${ready ? "" : "; contest emails stay off until RESEND_EMAIL_SCOPE is contests or all"}`
        : problems.join(", "),
      items: [
        { name: "RESEND_API_KEY", status: apiKeyStatus },
        { name: "RESEND_REPLY_TO", status: replyToStatus },
        { name: "RESEND_FROM", status: fromStatus },
        { name: "RESEND_EMAIL_SCOPE", status: scopeStatus },
      ],
    },
  };
}

async function checkSandboxSnapshots(
  db: AppDb,
  env: Env,
  now: Date
): Promise<LaunchCheckItem> {
  const parsedProcessing = parseFileProcessingSteps(env.FILE_PROCESSING);
  const needsMediaSandbox =
    parsedProcessing.steps.includes("video") ||
    parsedProcessing.steps.includes("essay_pdf");

  const rawRegion = trimmed(env, "SANDBOX_REGION");
  const region: SandboxRegion | undefined =
    rawRegion && (SANDBOX_REGIONS as readonly string[]).includes(rawRegion)
      ? (rawRegion as SandboxRegion)
      : undefined;
  const regionStatus: PresenceStatus = !rawRegion
    ? "missing"
    : region
      ? "set"
      : "invalid";

  const rawCert = trimmed(env, "SANDBOX_CERTIFICATE_SNAPSHOT_ID");
  const certStatus: PresenceStatus = !rawCert
    ? "missing"
    : SNAPSHOT_ID_RE.test(rawCert)
      ? "set"
      : "invalid";

  const rawClamav = trimmed(env, "SANDBOX_CLAMAV_SNAPSHOT_ID");
  const clamavEnvStatus: PresenceStatus = !rawClamav
    ? "missing"
    : SNAPSHOT_ID_RE.test(rawClamav)
      ? "set"
      : "invalid";

  const rawMedia = trimmed(env, "SANDBOX_MEDIA_SNAPSHOT_ID");
  const mediaStatus: PresenceStatus | "unset (optional)" = !rawMedia
    ? needsMediaSandbox
      ? "missing"
      : "unset (optional)"
    : SNAPSHOT_ID_RE.test(rawMedia)
      ? "set"
      : "invalid";

  const activeDbClamav = region
    ? await resolveClamavSnapshot(db, { region, now })
    : null;
  const clamavDbStatus: "set" | "missing" = activeDbClamav ? "set" : "missing";

  const refreshSettings = readClamavRefreshSettings({
    ...env,
    APP_ENV: "production",
  });
  const refreshInvalid =
    refreshSettings.kind === "invalid" ? refreshSettings.problems : [];

  const hasValidClamav =
    clamavEnvStatus === "set" ||
    (clamavEnvStatus === "missing" && clamavDbStatus === "set");
  const mediaOk = mediaStatus === "set" || mediaStatus === "unset (optional)";

  const ok =
    regionStatus === "set" &&
    certStatus === "set" &&
    hasValidClamav &&
    mediaOk &&
    refreshInvalid.length === 0;

  const problems: string[] = [];
  if (regionStatus !== "set") problems.push(`SANDBOX_REGION: ${regionStatus}`);
  if (certStatus !== "set") {
    problems.push(`SANDBOX_CERTIFICATE_SNAPSHOT_ID: ${certStatus}`);
  }
  if (!hasValidClamav) {
    problems.push(
      `SANDBOX_CLAMAV_SNAPSHOT_ID: ${clamavEnvStatus} (active db snapshot: ${clamavDbStatus})`
    );
  }
  if (!mediaOk) {
    problems.push(`SANDBOX_MEDIA_SNAPSHOT_ID: ${mediaStatus}`);
  }
  if (refreshInvalid.length > 0) {
    problems.push(...refreshInvalid);
  }

  return {
    id: "sandbox_snapshots",
    label: "Sandbox snapshots (Certificate, ClamAV & Media)",
    ok,
    detail: ok ? "set" : problems.join("; "),
    items: [
      { name: "SANDBOX_REGION", status: regionStatus },
      { name: "SANDBOX_CERTIFICATE_SNAPSHOT_ID", status: certStatus },
      { name: "SANDBOX_CLAMAV_SNAPSHOT_ID", status: clamavEnvStatus },
      { name: "clamav_snapshot (db)", status: clamavDbStatus },
      { name: "SANDBOX_MEDIA_SNAPSHOT_ID", status: mediaStatus },
      {
        name: "SANDBOX_CLAMAV_AUTO_REFRESH",
        status: isClamavAutoRefreshEnabled(env) ? "on" : "off",
      },
    ],
  };
}

function checkOffsiteBackup(env: Env): LaunchCheckItem {
  const rawSwitch = trimmed(env, "OFFSITE_COPY_ENABLED");
  const switchLabel =
    rawSwitch === undefined
      ? "off (default)"
      : rawSwitch === "true"
        ? "on"
        : rawSwitch === "false"
          ? "off"
          : "invalid";

  const settings = readOffsiteSettings({ ...env, APP_ENV: "production" });
  const credItems = OFFSITE_ENV_VARS.map((name) => ({
    name,
    status: presence(env, name),
  }));
  const allCredsPresent = credItems.every((item) => item.status === "set");

  if (settings.kind === "invalid") {
    return {
      id: "offsite_backup",
      label: "Off-site backup (R2 -> B2)",
      ok: false,
      detail: `switch=${switchLabel}; ${settings.problems.join("; ")}`,
      items: [
        { name: "OFFSITE_COPY_ENABLED", status: switchLabel },
        ...credItems,
      ],
    };
  }
  if (settings.kind === "disabled") {
    return {
      id: "offsite_backup",
      label: "Off-site backup (R2 -> B2)",
      ok: true,
      detail: `switch=${switchLabel}, credentials=${allCredsPresent ? "set" : "missing"}`,
      items: [
        { name: "OFFSITE_COPY_ENABLED", status: switchLabel },
        ...credItems,
      ],
    };
  }
  return {
    id: "offsite_backup",
    label: "Off-site backup (R2 -> B2)",
    ok: true,
    detail: `switch=${switchLabel}, credentials=set`,
    items: [
      { name: "OFFSITE_COPY_ENABLED", status: switchLabel },
      ...credItems,
    ],
  };
}

type PublicAssetUrlStatus = "unset" | "set" | "invalid";

function checkFileProcessing(
  env: Env,
  competitions: readonly LiveCompetition[]
): {
  item: LaunchCheckItem;
  stepsLabel: string;
  caps: ReadonlySet<FileCapability>;
  publicAssetStatus: PublicAssetUrlStatus;
} {
  const parsed = parseFileProcessingSteps(env.FILE_PROCESSING);
  const rawPublicAssetUrl =
    env.PUBLIC_ASSET_BASE_URL === "" ? undefined : env.PUBLIC_ASSET_BASE_URL;
  const publicAssetStatus: PublicAssetUrlStatus =
    rawPublicAssetUrl === undefined
      ? "unset"
      : HTTPS_URL_SCHEMA.safeParse(rawPublicAssetUrl).success
        ? "set"
        : "invalid";

  const hasWebStorage =
    presence(env, "R2_ACCOUNT_ID") === "set" &&
    presence(env, "R2_BUCKET") === "set" &&
    presence(env, "R2_WEB_ACCESS_KEY_ID") === "set" &&
    presence(env, "R2_WEB_SECRET_ACCESS_KEY") === "set";
  const rawRegion = trimmed(env, "SANDBOX_REGION");
  const validRegion =
    rawRegion !== undefined &&
    (SANDBOX_REGIONS as readonly string[]).includes(rawRegion);
  const rawMediaSnapshot = trimmed(env, "SANDBOX_MEDIA_SNAPSHOT_ID");
  const validMediaSnapshot =
    rawMediaSnapshot !== undefined && SNAPSHOT_ID_RE.test(rawMediaSnapshot);
  const hasSandboxMedia = validRegion && validMediaSnapshot;
  const stepsValid =
    parsed.invalidCount === 0 && parsed.dependencyErrors.length === 0;
  const caps = fileCapabilities({
    appEnv: "production",
    processing: {
      storage: hasWebStorage,
      steps: stepsValid ? parsed.steps : [],
      ...(hasSandboxMedia ? { sandboxMedia: true } : {}),
    },
  });

  const problems: string[] = [];
  if (parsed.invalidCount > 0) {
    problems.push(
      `FILE_PROCESSING has ${parsed.invalidCount} unknown step(s) (allowed: ${FILE_PROCESSING_STEPS.join(", ")})`
    );
  }
  for (const depError of parsed.dependencyErrors) {
    problems.push(`FILE_PROCESSING: ${depError}`);
  }
  if (
    stepsValid &&
    (parsed.steps.includes("video") || parsed.steps.includes("essay_pdf")) &&
    !hasSandboxMedia
  ) {
    problems.push(
      "FILE_PROCESSING video / essay_pdf requires SANDBOX_REGION and SANDBOX_MEDIA_SNAPSHOT_ID"
    );
  }
  if (publicAssetStatus === "invalid") {
    problems.push("PUBLIC_ASSET_BASE_URL must be an https:// URL");
  }
  // An essay can always be typed; everything else is a picture or a video.
  const essaysOnly =
    competitions.length > 0 &&
    competitions.every(
      ({ disciplines }) =>
        disciplines.length > 0 && disciplines.every((d) => d === "essay")
    );
  const missingStorage = STORAGE_ENV_VARS.filter(
    (name) => presence(env, name) === "missing"
  );
  const uploadNeeds = [
    ...(missingStorage.length > 0
      ? [`file storage (${missingStorage.join(", ")})`]
      : []),
    ...(stepsValid && !parsed.steps.includes("images")
      ? ["FILE_PROCESSING=scan,images"]
      : []),
  ];
  const uploadsOff =
    uploadNeeds.length > 0
      ? `artwork can't be uploaded without ${uploadNeeds.join(" and ")}`
      : null;
  if (uploadsOff && !essaysOnly) problems.push(uploadsOff);

  const stepsLabel = !stepsValid
    ? "invalid"
    : parsed.steps.length > 0
      ? parsed.steps.join(",")
      : "off";
  const fileProcessingItemStatus = !stepsValid
    ? "invalid"
    : parsed.steps.length > 0
      ? parsed.steps.join(",")
      : "off (default)";
  const publicAssetItemStatus =
    publicAssetStatus === "unset"
      ? "unset (public images off)"
      : publicAssetStatus;
  const activeCaps = ALL_CAPABILITIES.filter((cap) => caps.has(cap));
  const videoEssayStatus = `video=${caps.has("video") ? "on" : "off"}, essay_pdf=${caps.has("essay_pdf") ? "on" : "off"}`;

  return {
    stepsLabel,
    caps,
    publicAssetStatus,
    item: {
      id: "file_processing",
      label: "File processing & public asset URL",
      ok: problems.length === 0,
      warning: uploadsOff !== null,
      detail:
        problems.length > 0
          ? problems.join("; ")
          : uploadsOff
            ? `${uploadsOff}; every published contest takes only typed essays`
            : `FILE_PROCESSING=${fileProcessingItemStatus}, PUBLIC_ASSET_BASE_URL=${publicAssetItemStatus}`,
      items: [
        { name: "FILE_PROCESSING", status: fileProcessingItemStatus },
        { name: "PUBLIC_ASSET_BASE_URL", status: publicAssetItemStatus },
        {
          name: "fileCapabilities (active)",
          status:
            activeCaps.length > 0
              ? activeCaps.join(", ")
              : "none (fail-closed)",
        },
        { name: "video / essay_pdf", status: videoEssayStatus },
      ],
    },
  };
}

function checkCspMode(env: Env): { item: LaunchCheckItem; mode: CspMode } {
  const raw = trimmed(env, "CSP_MODE");
  const invalid =
    raw !== undefined && !(CSP_MODES as readonly string[]).includes(raw);
  const effective = cspMode("production", raw);
  return {
    mode: effective,
    item: {
      id: "csp_mode",
      label: "Content-Security-Policy mode",
      ok: !invalid,
      detail: invalid
        ? 'CSP_MODE is invalid (must be "report-only" or "enforce")'
        : raw === undefined
          ? `${effective} (default)`
          : effective,
    },
  };
}

/**
 * The site goes live before its migration runs. Until then anything that
 * reads the new tables fails, so their switches must stay off.
 */
function checkReleaseTables(
  stored: StoredSettings,
  tables: boolean
): LaunchCheckItem {
  const on = (
    ["accounts.suspensionEnabled", ASSISTANT_ACCESS_KEY] as const
  ).filter((key) => {
    const { value } = resolveSetting(key, stored.get(key), "production");
    return value !== false && value !== "off";
  });
  return {
    id: "release_tables",
    label: "Database update for the helper and account suspension",
    ok: tables || on.length === 0,
    warning: !tables,
    detail: tables
      ? "done"
      : on.length > 0
        ? `not run yet, so switch off now: ${on.join(", ")}`
        : "not run yet; run it before switching either on",
  };
}

const HELPER_NEEDS: Record<AssistantReadinessProblem, string> = {
  assistant_tables_missing: "the database update",
  assistant_sign_off_required: "a sign-off issue",
  assistant_documents_unpublished: "published Terms and Privacy",
  assistant_privacy_section_missing:
    "a Privacy section whose heading ends in {#helper}",
  assistant_contact_missing: "a contact email or phone in the site facts",
};

/** Who can use the helper now, and what opening it to everyone waits for. */
async function checkHelper(
  db: AppDb,
  env: Env,
  stored: StoredSettings,
  tables: boolean,
  now: Date
): Promise<LaunchCheckItem> {
  const value = (key: SettingKey) =>
    String(resolveSetting(key, stored.get(key), "production").value);
  const access = value(ASSISTANT_ACCESS_KEY);
  const real = await openAccess(db, { appEnv: "production", now });
  const signOffIssue = stored.get(ASSISTANT_ACCESS_KEY)?.signOffIssue ?? null;
  // As if it were signed off, to see what else is in the way.
  const next = await everyoneProblem(db, {
    signOffIssue: signOffIssue ?? 1,
    now,
  });
  const problems: AssistantReadinessProblem[] = [
    ...(tables ? [] : (["assistant_tables_missing"] as const)),
    ...(signOffIssue === null
      ? (["assistant_sign_off_required"] as const)
      : []),
    ...(next ? [next] : []),
  ];
  return {
    id: "helper",
    label: "Helper (Myna)",
    ok: true,
    warning: access !== real,
    detail: [
      access === real ? real : `really ${real}, though set to ${access}`,
      ...(problems.length > 0
        ? [
            `before everyone, next: ${problems.map((problem) => HELPER_NEEDS[problem]).join(", ")}`,
          ]
        : []),
    ].join("; "),
    items: [
      ...(
        [
          "assistant.monthlyBudgetDollars",
          "assistant.personMonthlyDollars",
          "assistant.dailyShares",
        ] as const
      ).map((key) => ({ name: key, status: value(key) })),
      {
        name: "AI_GATEWAY_API_KEY",
        status: trimmed(env, "AI_GATEWAY_API_KEY")
          ? "set"
          : "unset (Vercel signs the calls)",
      },
      {
        name: "PARALLEL_API_KEY",
        status: trimmed(env, "PARALLEL_API_KEY")
          ? "set"
          : "unset (no web search)",
      },
    ],
  };
}

function collectLaunchSwitches(
  settingsMap: ReadonlyMap<string, { value: unknown }>,
  env: Env,
  effectiveCspMode: CspMode,
  email: {
    scope: ResendEmailScope;
    hasCustomFrom: boolean;
    ready: boolean;
  },
  files: {
    stepsLabel: string;
    caps: ReadonlySet<FileCapability>;
    publicAssetStatus: PublicAssetUrlStatus;
  }
): Record<string, string | boolean> {
  const switches: Record<string, string | boolean> = {};
  for (const key of DB_LAUNCH_SWITCH_KEYS) {
    const resolved = resolveSetting(key, settingsMap.get(key), "production");
    switches[key] =
      typeof resolved.value === "boolean" || typeof resolved.value === "string"
        ? resolved.value
        : String(resolved.value);
  }

  switches["FILE_PROCESSING"] = files.stepsLabel;
  for (const cap of ALL_CAPABILITIES) {
    switches[`fileCapabilities.${cap}`] = files.caps.has(cap);
  }
  switches["PUBLIC_ASSET_BASE_URL"] = files.publicAssetStatus;

  switches["RESEND_EMAIL_SCOPE"] = email.scope;
  switches["RESEND_FROM"] = email.hasCustomFrom ? "custom" : "default";
  switches["emailSenderReady"] = email.ready;
  switches["PRODUCTION_EMAIL_TEMPLATES"] =
    `${PRODUCTION_EMAIL_TEMPLATES.size} templates (${[...PRODUCTION_EMAIL_TEMPLATES].join(", ")})`;
  switches["OFFSITE_COPY_ENABLED"] = isOffsiteCopyEnabled(env);
  switches["SANDBOX_CLAMAV_AUTO_REFRESH"] = isClamavAutoRefreshEnabled(env);
  switches["CSP_MODE"] = effectiveCspMode;

  return switches;
}

/** Runs every read-only launch readiness check against `db` and `env`. */
export async function runLaunchCheck({
  db,
  env,
  now = new Date(),
}: {
  db: AppDb;
  env: Env;
  now?: Date;
}): Promise<LaunchCheckReport> {
  const settingRows = await db
    .select({
      key: setting.key,
      value: setting.value,
      signOffIssue: setting.signOffIssue,
    })
    .from(setting);
  const settingsMap: StoredSettings = new Map(
    settingRows.map(({ key, ...row }) => [key, row] as const)
  );
  const smsEnabled = resolveSetting(
    "sms.enabled",
    settingsMap.get("sms.enabled"),
    "production"
  ).value;

  const competitions = await liveCompetitions(db);
  const tables = await hasAssistantTables(db);

  const [
    legalReviews,
    consentDocuments,
    signup,
    childRoutes,
    resultsStaff,
    siteFacts,
    competitionFees,
    smsDlt,
    sandboxSnapshots,
    helper,
  ] = await Promise.all([
    checkLegalReviews(db),
    checkConsentDocuments(db, competitions),
    checkSignup(db, settingsMap, now),
    checkChildRoutes(db, settingsMap),
    checkResultsStaff(db),
    checkSiteFacts(db, settingsMap),
    checkCompetitionFees(db, competitions),
    checkSmsDltTemplates(db, env, smsEnabled),
    checkSandboxSnapshots(db, env, now),
    checkHelper(db, env, settingsMap, tables, now),
  ]);

  const facilityAddress = checkFacilityAddress(settingsMap, competitions);
  const {
    item: emailProvider,
    scope: emailScope,
    hasCustomFrom,
    ready: emailReady,
  } = checkEmailProvider(env);
  const fileProcessing = checkFileProcessing(env, competitions);
  const offsiteBackup = checkOffsiteBackup(env);
  const { item: cspCheck, mode: effectiveCspMode } = checkCspMode(env);

  const checks: LaunchCheckItem[] = [
    legalReviews,
    consentDocuments,
    signup,
    childRoutes,
    resultsStaff,
    siteFacts,
    facilityAddress,
    competitionFees,
    smsDlt,
    emailProvider,
    sandboxSnapshots,
    fileProcessing.item,
    offsiteBackup,
    cspCheck,
    checkReleaseTables(settingsMap, tables),
    helper,
  ];
  const blockers = checks.filter((check) => !check.ok).length;
  const switches = collectLaunchSwitches(
    settingsMap,
    env,
    effectiveCspMode,
    {
      scope: emailScope,
      hasCustomFrom,
      ready: emailReady,
    },
    fileProcessing
  );

  return {
    ok: blockers === 0,
    blockers,
    checks,
    switches,
  };
}

/** Formats the report for terminal output without any secret values. */
export function formatLaunchCheckReport(report: LaunchCheckReport): string {
  const lines: string[] = [];
  lines.push("FoA Launch Readiness Check (read-only)");
  lines.push("======================================");
  lines.push("");
  lines.push(
    "Variables are read from this shell and .env files, not from Vercel."
  );
  lines.push("");
  lines.push("Checklist:");
  for (const check of report.checks) {
    lines.push(
      `  [${!check.ok ? "FAIL" : check.warning ? "WARN" : "OK  "}] ${check.label}: ${check.detail}`
    );
    if (check.items) {
      for (const sub of check.items) {
        lines.push(`         - ${sub.name}: ${sub.status}`);
      }
    }
  }
  lines.push("");
  lines.push("Launch switches as set (the checklist says what works):");
  for (const [key, value] of Object.entries(report.switches)) {
    lines.push(`  - ${key}: ${String(value)}`);
  }
  lines.push("");
  lines.push(
    report.ok
      ? "Result: No launch blockers found."
      : `Result: Launch blockers remain (${report.blockers} failing check${report.blockers === 1 ? "" : "s"}).`
  );
  return `${lines.join("\n")}\n`;
}
