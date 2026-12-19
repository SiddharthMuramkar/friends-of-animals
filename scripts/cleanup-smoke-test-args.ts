// The arguments of `pnpm owner:cleanup-smoke-test` and the database it may
// connect to, kept apart from the script so they can be tested without a
// database.

import { parseArgs } from "node:util";

import { COMPETITION_SLUG_PATTERN } from "../src/server/modules/competitions/domain/slug";
import { normaliseEmailAddress } from "../src/server/ports/email";
import { signupEmail } from "../src/server/identity/signup-eligibility";
import { importTarget, type ImportTarget } from "./import-pincodes-args";

export const CLEANUP_SMOKE_TEST_USAGE =
  "Usage: pnpm owner:cleanup-smoke-test --competition-slug <slug> " +
  "--institution-slug <slug-or-code-or-id> " +
  "[--allowlist-email <email> ...] " +
  "[--apply --confirm-delete <competition-slug>] " +
  "[--target <host>/<database>]";

const INSTITUTION_SLUG_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/;

export type CleanupSmokeTestArgs =
  | {
      ok: true;
      apply: boolean;
      competitionSlug: string;
      institutionSlug: string;
      confirmDelete?: string;
      allowlistEmails: string[];
      target?: string;
    }
  | { ok: false; error: string };

const refuse = (reason: string): CleanupSmokeTestArgs => ({
  ok: false,
  error: `${reason}\n${CLEANUP_SMOKE_TEST_USAGE}`,
});

export function parseCleanupSmokeTestArgs(
  argv: readonly string[]
): CleanupSmokeTestArgs {
  // `pnpm <script> -- --competition-slug x` passes the separator on.
  const args = argv[0] === "--" ? argv.slice(1) : [...argv];
  let values: {
    apply?: boolean;
    "competition-slug"?: string;
    "institution-slug"?: string;
    "confirm-delete"?: string;
    "allowlist-email"?: string[];
    target?: string;
  };
  try {
    ({ values } = parseArgs({
      args,
      options: {
        apply: { type: "boolean", default: false },
        "competition-slug": { type: "string" },
        "institution-slug": { type: "string" },
        "confirm-delete": { type: "string" },
        "allowlist-email": { type: "string", multiple: true },
        target: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }

  const competitionSlug = values["competition-slug"]?.trim();
  if (!competitionSlug || !COMPETITION_SLUG_PATTERN.test(competitionSlug)) {
    return refuse(
      "Give the target competition slug with --competition-slug (lowercase letters, digits and hyphens, 3-80 chars)."
    );
  }

  const institutionSlug = values["institution-slug"]?.trim();
  if (!institutionSlug || !INSTITUTION_SLUG_PATTERN.test(institutionSlug)) {
    return refuse(
      "Give the target institution slug, Institution ID (FOA-I-XXXXX) or UUID with --institution-slug."
    );
  }

  const apply = values.apply ?? false;
  const confirmDelete = values["confirm-delete"]?.trim();
  if (apply) {
    if (!confirmDelete) {
      return refuse(
        "Applying deletions requires --confirm-delete <competition-slug> matching --competition-slug exactly."
      );
    }
    if (confirmDelete !== competitionSlug) {
      return refuse(
        `--confirm-delete (${confirmDelete}) must exactly match --competition-slug (${competitionSlug}).`
      );
    }
  } else if (confirmDelete !== undefined && confirmDelete !== competitionSlug) {
    return refuse(
      `--confirm-delete (${confirmDelete}) does not match --competition-slug (${competitionSlug}).`
    );
  }

  const rawEmails = values["allowlist-email"] ?? [];
  const normalisedEmails = new Set<string>();
  for (const raw of rawEmails) {
    const email = signupEmail(raw);
    if (!email) {
      return refuse("Every --allowlist-email must be a valid email address.");
    }
    normalisedEmails.add(normaliseEmailAddress(email));
  }

  const target = values.target?.trim();
  return {
    ok: true,
    apply,
    competitionSlug,
    institutionSlug,
    ...(confirmDelete ? { confirmDelete } : {}),
    allowlistEmails: [...normalisedEmails].sort(),
    ...(target ? { target } : {}),
  };
}

export function cleanupTarget(
  url: string,
  confirmed: string | undefined
): ImportTarget {
  return importTarget(url, confirmed, {
    name: "a smoke-test cleanup",
    verb: "clean up",
  });
}
