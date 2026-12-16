import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";

import { authorize, type PolicyContext } from "../../access/can";
import type { Role } from "../../access/domain/roles";
import type { Actor } from "../../actor";
import type { AppDb } from "../../db/app-db";
import { financeApproval, ledgerPosting } from "../../db/schema";
import type { Clock } from "../../ports/clock";
import { readSetting } from "../settings/read";

import { insertFinanceRequest } from "./approval-requests";
import { postingDescription } from "./descriptions";
import { needsSecondApprover, thresholdMinor } from "./domain/approval";
import {
  checkLines,
  fromColumns,
  parsePostingSeq,
  reverseLines,
} from "./domain/posting";
import { isClosedForEntries } from "./periods";
import { findSourcePosting, LedgerPostingError, postToLedger } from "./post";
import { postingLines } from "./rows";

/**
 * A reversal waiting for a second approver, as the request stores it:
 * sequence and amount as decimal strings, since JSON has no bigint.
 */
export const reversalPayload = z.object({
  seq: z.string().regex(/^[1-9]\d{0,18}$/),
  postingId: z.uuid(),
  description: z.string().min(1),
  totalMinor: z.string().regex(/^[1-9]\d{0,18}$/),
});

export type ReversalPayload = z.infer<typeof reversalPayload>;

async function hasPendingReversalRequest(
  tx: AppDb,
  postingId: string,
  now: Date
) {
  const [row] = await tx
    .select({ id: financeApproval.id })
    .from(financeApproval)
    .where(
      and(
        eq(financeApproval.status, "pending"),
        eq(financeApproval.operation, "reversal"),
        sql`${financeApproval.payload} ->> 'postingId' = ${postingId}`,
        gt(financeApproval.expiresAt, now)
      )
    )
    .limit(1);
  return row !== undefined;
}

/** Posts an approved high-value reversal in the approver's transaction. */
export async function executeReversal(
  tx: AppDb,
  ctx: { actor: Actor; clock: Clock; actorRole: Role | null },
  payload: ReversalPayload,
  request: { id: string; requestedByUserId: string }
) {
  const number = parsePostingSeq(payload.seq);
  if (number === undefined) return { ok: false, error: "not_found" } as const;
  const [original] = await tx
    .select({
      id: ledgerPosting.id,
      sourceType: ledgerPosting.sourceType,
      competitionId: ledgerPosting.competitionId,
    })
    .from(ledgerPosting)
    .where(
      and(
        eq(ledgerPosting.id, payload.postingId),
        eq(ledgerPosting.seq, number)
      )
    )
    .for("update");
  if (!original) return { ok: false, error: "not_found" } as const;
  if (original.sourceType !== "manual")
    return { ok: false, error: "not_reversible" } as const;

  const lines = await postingLines(tx, original.id);
  try {
    const reversed = await postToLedger(tx, ctx, {
      source: { type: "reversal", id: original.id },
      occurredAt: ctx.clock.now(),
      description: postingDescription("reversal", { seq: number.toString() }),
      lines: reverseLines(lines.map(fromColumns)),
      reversalOfPostingId: original.id,
      competitionId: original.competitionId ?? undefined,
      createdByUserId: request.requestedByUserId,
    });
    if (reversed.outcome === "duplicate")
      return { ok: false, error: "already_reversed" } as const;
    return {
      ok: true,
      postingId: reversed.postingId,
      seq: reversed.seq,
    } as const;
  } catch (error) {
    if (error instanceof LedgerPostingError)
      return { ok: false, error: error.code } as const;
    throw error;
  }
}

export async function reversePosting(ctx: PolicyContext, seq: string | bigint) {
  const { role } = await authorize(ctx, "ledger.write");
  const number = parsePostingSeq(seq);
  if (number === undefined) return { ok: false, error: "not_found" } as const;
  try {
    return await reverse(ctx, role, number);
  } catch (error) {
    // A reversal is dated today: refused while the current month is locked.
    if (error instanceof LedgerPostingError && error.code === "period_locked")
      return { ok: false, error: error.code } as const;
    throw error;
  }
}

function reverse(
  ctx: PolicyContext,
  role: Awaited<ReturnType<typeof authorize>>["role"],
  number: bigint
) {
  return ctx.db.transaction(async (tx) => {
    const [original] = await tx
      .select({
        id: ledgerPosting.id,
        sourceType: ledgerPosting.sourceType,
        description: ledgerPosting.description,
        competitionId: ledgerPosting.competitionId,
      })
      .from(ledgerPosting)
      .where(eq(ledgerPosting.seq, number))
      .for("update");
    if (!original) return { ok: false, error: "not_found" } as const;
    if (original.sourceType !== "manual")
      return { ok: false, error: "not_reversible" } as const;

    const existing = await findSourcePosting(tx, {
      type: "reversal",
      id: original.id,
    });
    if (existing) return { ok: false, error: "already_reversed" } as const;

    const lines = await postingLines(tx, original.id);
    const reversedLines = reverseLines(lines.map(fromColumns));
    const checked = checkLines(reversedLines);
    if (!checked.ok) throw new LedgerPostingError(checked.error);

    const threshold = await readSetting(
      tx,
      "ledger.manualEntryApprovalThresholdRupees"
    );
    const waits = needsSecondApprover({
      operation: "reversal",
      totalMinor: checked.totalMinor,
      thresholdMinor: thresholdMinor(threshold),
    });

    if (!waits) {
      const reversed = await postToLedger(
        tx,
        { ...ctx, actorRole: role },
        {
          source: { type: "reversal", id: original.id },
          occurredAt: ctx.clock.now(),
          description: postingDescription("reversal", {
            seq: number.toString(),
          }),
          lines: reversedLines,
          reversalOfPostingId: original.id,
          competitionId: original.competitionId ?? undefined,
        }
      );
      if (reversed.outcome === "duplicate")
        return { ok: false, error: "already_reversed" } as const;
      return {
        ok: true,
        status: "posted",
        postingId: reversed.postingId,
        seq: reversed.seq,
      } as const;
    }

    const now = ctx.clock.now();
    if (await isClosedForEntries(tx, now))
      return { ok: false, error: "period_locked" } as const;
    if (await hasPendingReversalRequest(tx, original.id, now))
      return { ok: false, error: "request_pending" } as const;

    const requestId = await insertFinanceRequest(tx, ctx, role, {
      operation: "reversal",
      payload: {
        seq: number.toString(),
        postingId: original.id,
        description: original.description,
        totalMinor: checked.totalMinor.toString(),
      } satisfies ReversalPayload,
      audit: {
        seq: number.toString(),
        postingId: original.id,
        totalMinor: checked.totalMinor.toString(),
      },
    });
    return { ok: true, status: "pending_approval", requestId } as const;
  });
}
