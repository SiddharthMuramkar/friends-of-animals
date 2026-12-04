import { z } from "zod";

import {
  DATABASE_LOGINS,
  isNeonHost,
  isNeonPooledHost,
  verifiesFullTls,
} from "../src/server/db/database-url";
import { normaliseEmailAddress } from "../src/server/ports/email";
import {
  isLegacyWorkosStagingKey,
  workosStagingRecipients,
} from "../src/server/ports/workos-environment";
import { hostInDoubt } from "../src/server/seed/target";

export class RehearsalBootstrapError extends Error {}

const identifier = z.string().regex(/^[a-z0-9-]{1,128}$/);
const branchId = identifier.startsWith("br-");
const endpointId = identifier.startsWith("ep-");
const targetIds = {
  projectId: identifier,
  branchId,
  endpointId,
};
const scopeSchema = z.strictObject({
  ...targetIds,
  projectName: identifier.startsWith("foa-rehearsal-"),
  branchName: identifier.startsWith("rehearsal-"),
  region: identifier,
  database: z.string().regex(/^foa_rehearsal_[a-z0-9_]{1,49}$/),
  staffEmail: z.email().max(254),
  liveTargets: z.array(z.strictObject(targetIds)).min(1),
});
const liveName = /(?:^|[-_])(?:prod|production|live)(?:$|[-_])/;
type Scope = z.infer<typeof scopeSchema>;

const projectResponse = z.object({
  project: z.object({
    id: z.string(),
    name: z.string(),
    region_id: z.string(),
    pg_version: z.literal(18),
  }),
});
const branchResponse = z.object({
  branch: z.object({
    id: z.string(),
    name: z.string(),
    project_id: z.string(),
    protected: z.literal(false),
  }),
});
const endpointResponse = z.object({
  endpoint: z.object({
    id: z.string(),
    project_id: z.string(),
    branch_id: z.string(),
    region_id: z.string(),
    type: z.literal("read_write"),
    host: z.hostname(),
  }),
});

export function rehearsalScope(
  raw: unknown,
  env: Record<string, string | undefined>
): Scope {
  const workosApiKey = env.WORKOS_API_KEY?.trim();
  if (
    (env.APP_ENV !== undefined && env.APP_ENV !== "local") ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
    env.VERCEL !== undefined ||
    env.VERCEL_ENV !== undefined ||
    env.CI === "true" ||
    env.GITHUB_ACTIONS === "true" ||
    env.FOA_PRODUCTION_TARGET !== undefined ||
    env.PROD_OPS_DATABASE_URL !== undefined ||
    env.WORKOS_PRODUCTION_CREDENTIALS_SHA256 !== undefined ||
    (workosApiKey && !isLegacyWorkosStagingKey(workosApiKey))
  )
    throw new RehearsalBootstrapError(
      "Run the rehearsal bootstrap in an isolated local shell."
    );

  const scope = scopeSchema.safeParse(raw);
  if (!scope.success)
    throw new RehearsalBootstrapError("Invalid rehearsal scope file.");
  const target = scope.data;
  if (
    [target.projectName, target.branchName, target.database].some((name) =>
      liveName.test(name)
    ) ||
    target.liveTargets.some(
      (live) =>
        live.projectId === target.projectId ||
        live.branchId === target.branchId ||
        live.endpointId === target.endpointId
    )
  )
    throw new RehearsalBootstrapError(
      "Rehearsal scope conflicts with a live target."
    );

  const staffEmail = normaliseEmailAddress(target.staffEmail);
  if (
    !workosStagingRecipients(env.WORKOS_STAGING_RECIPIENTS)?.has(staffEmail)
  ) {
    throw new RehearsalBootstrapError(
      "Synthetic staff must be on the WorkOS Staging recipient list."
    );
  }
  return { ...target, staffEmail };
}

/** Resolve the database host without using either Postgres credential. */
export async function verifiedDirectHost(
  scope: Scope,
  token: string | undefined,
  request: typeof fetch = fetch
): Promise<string> {
  const refusal = new RehearsalBootstrapError(
    "Neon could not verify the isolated rehearsal target."
  );
  if (!token || !/^\S+$/.test(token)) throw refusal;

  async function get(path: string) {
    const response = await request(`https://console.neon.tech/api/v2${path}`, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw refusal;
    return response.json() as Promise<unknown>;
  }

  const projectPath = `/projects/${scope.projectId}`;
  try {
    const [projectData, branchData, endpointData] = await Promise.all([
      get(projectPath),
      get(`${projectPath}/branches/${scope.branchId}`),
      get(`${projectPath}/endpoints/${scope.endpointId}`),
    ]);
    const { project } = projectResponse.parse(projectData);
    const { branch } = branchResponse.parse(branchData);
    const { endpoint } = endpointResponse.parse(endpointData);
    if (
      project.id === scope.projectId &&
      project.name === scope.projectName &&
      project.region_id === scope.region &&
      branch.id === scope.branchId &&
      branch.name === scope.branchName &&
      branch.project_id === scope.projectId &&
      endpoint.id === scope.endpointId &&
      endpoint.project_id === scope.projectId &&
      endpoint.branch_id === scope.branchId &&
      endpoint.region_id === scope.region &&
      endpoint.host.startsWith(`${scope.endpointId}.`) &&
      endpoint.host.endsWith(".neon.tech")
    )
      return endpoint.host;
  } catch {
    throw refusal;
  }
  throw refusal;
}

export function rehearsalConnection(
  url: string | undefined,
  directHost: string,
  database: string,
  role: "app" | "migrator"
): string {
  const parsed = URL.parse(url ?? "");
  const pooled = role === "app";
  const expectedHost = pooled
    ? directHost.replace(".", "-pooler.")
    : directHost;
  if (
    !url ||
    !parsed ||
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    hostInDoubt(url) ||
    !isNeonHost(url) ||
    !verifiesFullTls(url) ||
    isNeonPooledHost(url) !== pooled ||
    parsed.hostname !== expectedHost ||
    (parsed.port && parsed.port !== "5432") ||
    parsed.pathname !== `/${database}` ||
    parsed.username !== DATABASE_LOGINS[role] ||
    !parsed.password ||
    [...parsed.searchParams.keys()].some(
      (key) => !["sslmode", "channel_binding"].includes(key)
    ) ||
    parsed.searchParams.getAll("channel_binding").length > 1 ||
    (parsed.searchParams.has("channel_binding") &&
      parsed.searchParams.get("channel_binding") !== "require")
  )
    throw new RehearsalBootstrapError(
      "Database connection does not match the verified rehearsal target and login."
    );
  return url;
}
