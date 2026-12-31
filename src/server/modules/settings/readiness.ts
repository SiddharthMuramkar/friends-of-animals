import type { AppEnv } from "../../../lib/site";
import type { AppDb } from "../../db/app-db";
import { hasPublishedSignupDocuments } from "../../identity/signup-eligibility";
import { SIGNUP_MODE_KEY, signupMode } from "../../identity/signup-mode";
import { SUSPENSION_KEY } from "../../identity/suspension-fields";
import { ASSISTANT_ACCESS_KEY } from "../assistant/access";
import {
  everyoneProblem,
  type AssistantReadinessProblem,
} from "../assistant/readiness";
import { hasAssistantTables } from "../assistant/tables";
import { childRouteDocumentsPublished } from "../consent/child-route-settings";
import { isChildRouteSetting } from "../consent/domain/child-route-settings";

export type SettingReadinessProblem =
  | "invalid_sign_off"
  | "sign_off_required"
  | "signup_documents_unpublished"
  | "child_route_sign_off_required"
  | "child_route_documents_unpublished"
  | AssistantReadinessProblem;

type ReadinessResult =
  | { ok: true; signOffIssue: number | null }
  | { ok: false; error: "not_ready"; reason: SettingReadinessProblem };

const SIGNUP_ACCESS = { closed: 0, listed: 1, open: 2 } as const;

function issueReference(input: unknown): number | null {
  const plain =
    typeof input === "string" ? input.trim().replace(/^#/, "") : input;
  const issue =
    typeof plain === "string" && /^[1-9]\d*$/.test(plain)
      ? Number(plain)
      : plain;
  return typeof issue === "number" &&
    Number.isInteger(issue) &&
    issue >= 1 &&
    issue <= 2_147_483_647
    ? issue
    : null;
}

export async function checkSettingReadiness(
  tx: AppDb,
  {
    key,
    appEnv,
    previous,
    next,
    previousIssue,
    suppliedIssue,
    now,
  }: {
    key: string;
    appEnv: AppEnv;
    previous: unknown;
    next: unknown;
    previousIssue: number | null;
    suppliedIssue?: unknown;
    now: Date;
  }
): Promise<ReadinessResult> {
  const before = signupMode(previous, appEnv);
  const after = signupMode(next, appEnv);
  const signup = key === SIGNUP_MODE_KEY;
  const childRoute = isChildRouteSetting(key);
  if (childRoute && next !== true) return { ok: true, signOffIssue: null };
  if (signup && after === "closed") return { ok: true, signOffIssue: null };
  if (signup && SIGNUP_ACCESS[after] < SIGNUP_ACCESS[before]) {
    return { ok: true, signOffIssue: previousIssue };
  }

  const provided = suppliedIssue != null && suppliedIssue !== "";
  const issue = provided ? issueReference(suppliedIssue) : null;
  if (provided && issue === null) {
    return { ok: false, error: "not_ready", reason: "invalid_sign_off" };
  }
  if (key === ASSISTANT_ACCESS_KEY) {
    if (next === "off") return { ok: true, signOffIssue: null };
    const signOffIssue = issue ?? previousIssue;
    const reason = !(await hasAssistantTables(tx))
      ? "assistant_tables_missing"
      : next === "everyone" && appEnv === "production"
        ? await everyoneProblem(tx, { signOffIssue, now })
        : null;
    return reason === null
      ? { ok: true, signOffIssue }
      : { ok: false, error: "not_ready", reason };
  }
  // Every sign-in reads the suspensions once this is on.
  if (
    key === SUSPENSION_KEY &&
    next === true &&
    !(await hasAssistantTables(tx))
  ) {
    return {
      ok: false,
      error: "not_ready",
      reason: "assistant_tables_missing",
    };
  }
  if (childRoute) {
    const signOffIssue = issue ?? (previous === true ? previousIssue : null);
    if (signOffIssue === null)
      return {
        ok: false,
        error: "not_ready",
        reason: "child_route_sign_off_required",
      };
    if (!(await childRouteDocumentsPublished(tx, key))) {
      return {
        ok: false,
        error: "not_ready",
        reason: "child_route_documents_unpublished",
      };
    }
    return { ok: true, signOffIssue };
  }
  if (
    signup &&
    appEnv === "production" &&
    (SIGNUP_ACCESS[after] > SIGNUP_ACCESS[before] ||
      previousIssue === null ||
      provided)
  ) {
    if (issue === null)
      return { ok: false, error: "not_ready", reason: "sign_off_required" };
    if (!(await hasPublishedSignupDocuments(tx, now))) {
      return {
        ok: false,
        error: "not_ready",
        reason: "signup_documents_unpublished",
      };
    }
  }
  return { ok: true, signOffIssue: issue ?? previousIssue };
}
