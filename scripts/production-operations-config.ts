import { z } from "zod";
import type { ProductionOperation } from "../src/server/access/production-operations";
import {
  DATABASE_LOGINS,
  isNeonHost,
  isNeonPooledHost,
  verifiesFullTls,
} from "../src/server/db/database-url";
import { hostInDoubt } from "../src/server/seed/target";

export class ProductionOperationsConfigError extends Error {
  override name = "ProductionOperationsConfigError";
}

const SAFE_QUERY_KEYS = new Set([
  "sslmode",
  "sslnegotiation",
  "channel_binding",
]);
const DATABASE_PATH = /^\/[a-zA-Z0-9_-]{1,63}$/;

/**
 * Validate both login URLs against the same explicitly confirmed unpooled
 * endpoint/database. Never include the supplied URL or target in a message.
 */
export function productionConnection(
  url: string | undefined,
  confirmed: string | undefined,
  role: "app" | "migrator"
): { url: string; database: string } {
  const parsed = URL.parse(url ?? "");
  if (
    !url ||
    !parsed ||
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    hostInDoubt(url) ||
    !isNeonHost(url) ||
    !verifiesFullTls(url) ||
    (parsed.port && parsed.port !== "5432") ||
    !DATABASE_PATH.test(parsed.pathname) ||
    [...parsed.searchParams.keys()].some((key) => !SAFE_QUERY_KEYS.has(key))
  )
    throw new ProductionOperationsConfigError(
      "Production database URL is invalid for protected operations."
    );

  const pooled = isNeonPooledHost(url);
  if (
    parsed.username !== DATABASE_LOGINS[role] ||
    !parsed.password ||
    pooled !== (role === "app")
  )
    throw new ProductionOperationsConfigError(
      role === "app"
        ? "Production operations require the restricted pooled app login."
        : "Production verification requires the direct migrator login."
    );

  const directHost = pooled
    ? parsed.hostname.replace(/-pooler\./, ".")
    : parsed.hostname;
  const database = parsed.pathname.slice(1);
  if (confirmed !== `${directHost}/${database}`)
    throw new ProductionOperationsConfigError(
      "Confirmed production database target does not match."
    );
  return { url, database };
}

export function parseProductionOperation(
  env: Record<string, string | undefined>
): { url: string; database: string; operation: ProductionOperation } {
  if (
    env.APP_ENV !== "production" ||
    env.GITHUB_ACTIONS !== "true" ||
    env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    env.GITHUB_REF !== "refs/heads/main"
  )
    throw new ProductionOperationsConfigError(
      "Use the approved production workflow from main."
    );

  const connection = productionConnection(
    env.PROD_OPS_DATABASE_URL,
    env.FOA_PRODUCTION_TARGET,
    "app"
  );
  const dryRun = env.FOA_PRODUCTION_DRY_RUN;
  if (dryRun !== undefined && dryRun !== "true" && dryRun !== "false")
    throw new ProductionOperationsConfigError("Invalid dry-run mode.");

  const kind = env.FOA_PRODUCTION_OPERATION;
  if (kind === "preflight")
    return { ...connection, operation: { kind: "preflight" } };
  if (kind !== "bootstrap-first-admin" && kind !== "reset-second-factor")
    throw new ProductionOperationsConfigError(
      "Unsupported production operation."
    );

  const address =
    kind === "bootstrap-first-admin"
      ? env.PROD_FIRST_ADMIN_EMAIL
      : env.PROD_RECOVERY_ADMIN_EMAIL;
  const email = z.email().max(254).safeParse(address?.trim());
  if (!email.success)
    throw new ProductionOperationsConfigError(
      "A valid temporary email secret is required."
    );
  return {
    ...connection,
    operation: { kind, email: email.data, dryRun: dryRun !== "false" },
  };
}
