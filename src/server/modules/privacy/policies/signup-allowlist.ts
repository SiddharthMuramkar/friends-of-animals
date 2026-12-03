import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { legalHold, signupAllowlistEntry } from "../../../db/schema";
import { signupAllowlistHashesForAccounts } from "../../../identity/signup-eligibility";
import { instant, rowPolicy } from "./define";
import type { RetentionPolicy } from "./types";

const expiry = instant(
  sql`least(${signupAllowlistEntry.expiresAt}, ${signupAllowlistEntry.revokedAt})`,
  signupAllowlistEntry.expiresAt
);

const expired = rowPolicy({
  key: "expiredSignupAllowlist",
  table: signupAllowlistEntry,
  action: "delete",
  period: { kind: "fixed" },
  anchor: expiry,
  orderByAnchor: true,
});

export const EXPIRED_SIGNUP_ALLOWLIST: RetentionPolicy = {
  ...expired,
  async candidates(db, query) {
    const page = await expired.candidates(db, query);
    if (page.candidates.length === 0) return page;
    const held = await db
      .select({ id: legalHold.subjectId })
      .from(legalHold)
      .where(
        and(eq(legalHold.subjectType, "user"), isNull(legalHold.releasedAt))
      );
    const accounts = await signupAllowlistHashesForAccounts(
      db,
      query.blindIndex,
      held.map(({ id }) => id)
    );
    if (accounts.length === 0) return page;
    const accountByHash = new Map(accounts.map(({ hash, id }) => [hash, id]));
    const entries = await db
      .select({
        id: signupAllowlistEntry.id,
        hash: signupAllowlistEntry.emailHash,
      })
      .from(signupAllowlistEntry)
      .where(
        inArray(
          signupAllowlistEntry.id,
          page.candidates.map(({ id }) => id)
        )
      );
    const ownerByEntry = new Map(
      entries.map(({ id, hash }) => [id, accountByHash.get(hash)])
    );
    return {
      ...page,
      candidates: page.candidates.map((candidate) => {
        const id = ownerByEntry.get(candidate.id);
        return id === undefined
          ? candidate
          : {
              ...candidate,
              subjects: [{ type: "user", id }],
            };
      }),
    };
  },
};
