import { randomUUID } from "node:crypto";
import { and, eq, gt, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import {
  auditLog,
  signupAllowlistEntry,
  user,
  workosRetentionControl,
  workosRetentionGuard,
} from "../../db/schema";
import {
  lockSignupPolicy,
  SIGNUP_ALLOWLIST_EMAIL,
  signupEmail,
} from "../../identity/signup-eligibility";
import {
  approvedWorkOSDeletionRecorded,
  lockWorkOSIdentity,
} from "../../identity/workos-erasure-lock";
import { workosUserId } from "../../identity/workos-identifiers";
import {
  lockWorkOSRetentionEmail,
  workOSRetentionControlFor,
  workOSRetentionEmailHash,
} from "../../identity/workos-retention-guard";
import type { OutboxDeps } from "../../outbox/handlers";
import {
  IdentityUnavailableError,
  type WorkOSIdentityDirectory,
  type WorkOSIdentityPresence,
} from "../../ports/identity-provider";

const ACTION = "identity.workos_unused_retention";
const PAGE_SIZE = 4;
const MAX_PAGES = 4;
const HOUR_MS = 60 * 60_000;
const CLAIM_MS = 5 * 60_000;
const WORKER = { kind: "system", process: "worker" } as const;
const guard = workosRetentionGuard;

type Deps = Pick<
  OutboxDeps,
  "db" | "blindIndex" | "clock" | "settings" | "workosIdentityDirectory"
>;
type Candidate = { providerUserId: string; emailHash: string };
type Claim = Candidate & { token: string; deleteStarted: boolean };
type Step = { eventId: string; phase: number; occurrence: string };

function eligible(record: WorkOSIdentityPresence, cutoff: number) {
  return (
    !record.hasExternalId &&
    record.createdAt.getTime() < cutoff &&
    (record.lastSignInAt === null || record.lastSignInAt.getTime() < cutoff)
  );
}

async function protectedLocally(
  db: AppDb,
  deps: Deps,
  email: string,
  id: string
) {
  const [linked] = await db
    .select({ id: user.id })
    .from(user)
    .where(or(eq(user.workosUserId, id), eq(user.email, email)))
    .limit(1);
  if (linked || (await approvedWorkOSDeletionRecorded(db, id))) return true;
  const [invited] = await db
    .select({ id: signupAllowlistEntry.id })
    .from(signupAllowlistEntry)
    .where(
      and(
        eq(
          signupAllowlistEntry.emailHash,
          deps.blindIndex.of(SIGNUP_ALLOWLIST_EMAIL, email)
        ),
        isNull(signupAllowlistEntry.revokedAt),
        gt(signupAllowlistEntry.expiresAt, deps.clock.now())
      )
    )
    .limit(1);
  return invited !== undefined;
}

async function lockCandidate(
  tx: AppDb,
  { providerUserId, emailHash }: Candidate
) {
  await lockWorkOSIdentity(tx, providerUserId);
  await lockSignupPolicy(tx, "share");
  await lockWorkOSRetentionEmail(tx, emailHash);
}

async function takeClaim(
  deps: Deps,
  candidate: Candidate,
  email?: string
): Promise<Claim | null> {
  return deps.db.transaction(async (tx) => {
    await lockCandidate(tx, candidate);
    if (!(await workOSRetentionControlFor(tx, deps.blindIndex)))
      throw new IdentityUnavailableError();
    const now = deps.clock.now();
    const [row] = await tx
      .select()
      .from(guard)
      .where(eq(guard.emailHash, candidate.emailHash));
    if (row?.providerUserId && row.providerUserId !== candidate.providerUserId)
      return null;
    if (row?.providerUserId) {
      if (row.claimUntil && row.claimUntil > now) return null;
    } else if (
      !email ||
      (row && row.authUntil > now) ||
      (await protectedLocally(tx, deps, email, candidate.providerUserId))
    ) {
      return null;
    }
    const [sameId] = await tx
      .select({ emailHash: guard.emailHash })
      .from(guard)
      .where(eq(guard.providerUserId, candidate.providerUserId));
    if (sameId && sameId.emailHash !== candidate.emailHash) return null;
    const token = randomUUID();
    const lease = {
      claimToken: token,
      claimUntil: new Date(now.getTime() + CLAIM_MS),
    };
    await tx
      .insert(guard)
      .values({ ...candidate, ...lease, authUntil: now })
      .onConflictDoUpdate({
        target: guard.emailHash,
        set: { providerUserId: candidate.providerUserId, ...lease },
      });
    return { ...candidate, token, deleteStarted: row?.deleteStarted ?? false };
  });
}

function owns(claim: Claim) {
  return and(
    eq(guard.emailHash, claim.emailHash),
    eq(guard.providerUserId, claim.providerUserId),
    eq(guard.claimToken, claim.token)
  );
}

async function releaseClaim(deps: Deps, claim: Claim, absent: boolean) {
  // An armed attempt may still be in flight after its worker's lease expires.
  // Admit authentication again only once this immutable provider ID is gone.
  await deps.db
    .delete(guard)
    .where(
      and(owns(claim), absent ? undefined : eq(guard.deleteStarted, false))
    );
}

async function arm(deps: Deps, claim: Claim, email: string) {
  return deps.db.transaction(async (tx) => {
    await lockCandidate(tx, claim);
    if (
      !(await workOSRetentionControlFor(tx, deps.blindIndex)) ||
      (await protectedLocally(tx, deps, email, claim.providerUserId))
    )
      return false;
    const [updated] = await tx
      .update(guard)
      .set({ deleteStarted: true })
      .where(and(owns(claim), gt(guard.claimUntil, deps.clock.now())))
      .returning({ id: guard.claimToken });
    return updated !== undefined;
  });
}

async function applyClaim(
  deps: Deps,
  directory: WorkOSIdentityDirectory,
  claim: Claim,
  cutoff: number
) {
  const remove = directory.removeUnused;
  if (!remove) throw new IdentityUnavailableError();
  const fresh = await directory
    .inspect(claim.providerUserId)
    .catch(async () => {
      if (!claim.deleteStarted) await releaseClaim(deps, claim, false);
      throw new IdentityUnavailableError();
    });
  if (!fresh) {
    await releaseClaim(deps, claim, true);
    return claim.deleteStarted ? "deleted" : "absent";
  }
  const email = signupEmail(fresh.email);
  if (
    email &&
    fresh.providerUserId === claim.providerUserId &&
    workOSRetentionEmailHash(deps.blindIndex, email) === claim.emailHash &&
    eligible(fresh, cutoff) &&
    (await arm(deps, claim, email))
  ) {
    await remove(claim.providerUserId).catch(() => {
      throw new IdentityUnavailableError();
    });
    await releaseClaim(deps, claim, true);
    return "deleted";
  }
  if (claim.deleteStarted) throw new IdentityUnavailableError();
  await releaseClaim(deps, claim, false);
  return "protected";
}

async function censusCandidate(
  deps: Deps,
  directory: WorkOSIdentityDirectory,
  candidate: WorkOSIdentityPresence,
  cutoff: number
) {
  const email = signupEmail(candidate.email);
  const id = workosUserId.safeParse(candidate.providerUserId).data;
  if (!email || !id || !eligible(candidate, cutoff)) return "protected";
  if (directory.removeUnused) {
    const claim = await takeClaim(
      deps,
      {
        providerUserId: id,
        emailHash: workOSRetentionEmailHash(deps.blindIndex, email),
      },
      email
    );
    return claim ? applyClaim(deps, directory, claim, cutoff) : "protected";
  }
  if (await protectedLocally(deps.db, deps, email, id)) return "protected";
  const fresh = await directory.inspect(id);
  return fresh &&
    fresh.providerUserId === id &&
    signupEmail(fresh.email) === email &&
    eligible(fresh, cutoff)
    ? "eligible"
    : "protected";
}

async function recorded(db: AppDb, eventId: string) {
  const [row] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "nightly_step"),
        eq(auditLog.entityId, eventId),
        eq(auditLog.action, ACTION)
      )
    )
    .limit(1);
  return row !== undefined;
}

async function recoverInterruptedClaim(
  deps: Deps,
  directory: WorkOSIdentityDirectory,
  cutoff: number
) {
  const [row] = await deps.db
    .select({
      providerUserId: guard.providerUserId,
      emailHash: guard.emailHash,
    })
    .from(guard)
    .where(
      and(
        isNotNull(guard.providerUserId),
        lte(guard.claimUntil, deps.clock.now())
      )
    )
    .orderBy(guard.claimUntil)
    .limit(1);
  if (!row?.providerUserId) return false;
  const claim = await takeClaim(deps, {
    ...row,
    providerUserId: row.providerUserId,
  });
  return claim
    ? (await applyClaim(deps, directory, claim, cutoff)) === "deleted"
    : false;
}

/** No provider call holds a DB transaction. Cursor and audit commit together. */
export async function runWorkOSIdentityRetention(
  deps: Deps,
  { eventId, phase, occurrence }: Step,
  next: (tx: AppDb, cursor: { phase: number }) => Promise<unknown>
) {
  const directory = deps.workosIdentityDirectory;
  if (!directory || phase >= MAX_PAGES || (await recorded(deps.db, eventId)))
    return;
  const control = await workOSRetentionControlFor(deps.db, deps.blindIndex);
  if (!control) {
    if (directory.removeUnused) throw new IdentityUnavailableError();
    return;
  }
  const cutoff =
    Date.parse(occurrence) -
    (await deps.settings.get("retention.workosUnusedIdentityHours")) * HOUR_MS;
  const deletedOnRecovery =
    directory.removeUnused && phase === 0
      ? await recoverInterruptedClaim(deps, directory, cutoff)
      : false;
  const page = await directory.list({
    after: control.cursor ?? undefined,
    limit: PAGE_SIZE,
  });
  const identities = page.identities.slice(0, PAGE_SIZE);
  let matching = 0;
  let deleted = Number(deletedOnRecovery);
  for (const candidate of identities) {
    const result = await censusCandidate(deps, directory, candidate, cutoff);
    if (result === "eligible") matching++;
    if (result === "deleted") deleted++;
  }
  const following =
    page.nextCursor && page.nextCursor !== control.cursor
      ? page.nextCursor
      : null;
  await deps.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(347, hashtext(${eventId}))`
    );
    if (await recorded(tx, eventId)) return;
    const [advanced] = await tx
      .update(workosRetentionControl)
      .set({ cursor: following })
      .where(
        and(
          eq(workosRetentionControl.keyProof, control.keyProof),
          control.cursor === null
            ? isNull(workosRetentionControl.cursor)
            : eq(workosRetentionControl.cursor, control.cursor)
        )
      )
      .returning({ cursor: workosRetentionControl.cursor });
    if (!advanced) return;
    await recordAudit(
      tx,
      { clock: deps.clock, actor: WORKER },
      {
        action: ACTION,
        entity: { type: "nightly_step", id: eventId },
        before: null,
        after: {
          observed: identities.length,
          eligible: matching + deleted,
          deleted,
        },
        actorRole: null,
      }
    );
    if (following && phase + 1 < MAX_PAGES)
      await next(tx, { phase: phase + 1 });
  });
  // Expired authentication markers hold only a blind index. A concurrently
  // renewed row fails the timestamp condition when Postgres rechecks it.
  if (phase === 0) {
    const expired = deps.db
      .select({ key: guard.emailHash })
      .from(guard)
      .where(
        and(isNull(guard.providerUserId), lt(guard.authUntil, deps.clock.now()))
      )
      .limit(128);
    await deps.db
      .delete(guard)
      .where(
        and(
          isNull(guard.providerUserId),
          lt(guard.authUntil, deps.clock.now()),
          sql`${guard.emailHash} in (${expired})`
        )
      );
  }
}
