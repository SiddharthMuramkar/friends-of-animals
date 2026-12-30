// How many of each write a signed-in person can make in an hour, so one
// account can't flood staff queues, other people's inboxes or storage. Each
// is the account's own, so a school behind one network shares nothing, and
// far above a busy day: a teacher adding 200 pupils' work never meets them.
// Leaving, cancelling and withdrawing have none: what they undo is counted.
//
// Loads under plain Node: relative imports only.

import type { UseCaseContext } from "../../use-cases";
import { formKeyedHash } from "./keyed-hash";
import { takeFormAllowance } from "./rate-limit";

export const MEMBER_WRITES_PER_HOUR = {
  "institution.register": 10,
  "institution.coordinator_invite": 60,
  "directory.register": 10,
  "directory.update": 60,
  "adoption.listing": 300,
  "adoption.apply": 20,
  "event.register": 60,
  "club.apply": 20,
  "club.join": 60,
  "community.profile": 60,
  "community.ambassador": 10,
  "volunteer.apply": 20,
  "file.upload": 1500,
} as const;

/** The messages say "in an hour": no window lasts longer. */
const HOUR_MS = 60 * 60 * 1000;

export type MemberRateLimited = { ok: false; error: "rate_limited" };

/**
 * Takes one `write` from the signed-in person's allowance: null, or the
 * refusal to answer with. Call it once the action is authorized and its
 * input checked, so mistyped forms don't count.
 */
export async function memberWriteLimit(
  ctx: Pick<UseCaseContext, "db" | "clock" | "actor" | "blindIndex">,
  write: keyof typeof MEMBER_WRITES_PER_HOUR
): Promise<MemberRateLimited | null> {
  if (ctx.actor.kind !== "user") return null;
  const allowance = await takeFormAllowance(ctx.db, {
    form: write,
    rules: [
      {
        scope: "user",
        key: ctx.actor.userId,
        max: MEMBER_WRITES_PER_HOUR[write],
        windowMs: HOUR_MS,
      },
    ],
    now: ctx.clock.now(),
    hash: formKeyedHash(ctx),
  });
  return allowance.ok ? null : { ok: false, error: "rate_limited" };
}
