// A wake-up is only a hint to read the Outbox. No event identity or
// payload leaves the database, and local drains don't require a wake-up.
// Each Wake-up names its queue (./queues.ts, #349): the default queue is
// the implicit one, so its signals look as they did before.
import type { AppDb } from "../db/app-db";
import type { ErrorReporter } from "../ports/errors";
import { WAKE_QUEUES, type WakeQueue } from "./queues";

export type { WakeQueue } from "./queues";

/** Ring `queue`'s topic (default when omitted) for work due at `at`. */
export type Wakeup = (at: Date, queue?: WakeQueue) => Promise<void>;
/** Called once per queue that a committed write added Deliveries to. */
export type Committed = (times: readonly Date[], queue: WakeQueue) => void;

const collectors = new WeakMap<AppDb, Committed>();

/** Call `wake` for `queue`, leaving the default queue implicit. */
export function ring(wake: Wakeup, at: Date, queue: WakeQueue): Promise<void> {
  return queue === "default" ? wake(at) : wake(at, queue);
}

/** Record a signal after a successful write. Unwrapped databases (seeds,
 * harnesses, manual drains) never publish anything. */
export function recordWake(
  db: AppDb,
  at: Date,
  queue: WakeQueue = "default"
): void {
  collectors.get(db)?.([at], queue);
}

/** Give each transaction its own collector. Merge a savepoint's signals
 * only after it succeeds, and dispatch only after the root commit: a
 * successful callback does not imply that COMMIT itself succeeded. */
export function withPostCommitWake<T extends AppDb>(
  db: T,
  committed: Committed
): T {
  const proxy = new Proxy(db, {
    get(target, property) {
      if (property === "transaction") {
        const transaction: AppDb["transaction"] = async (run, config) => {
          const times = new Map<WakeQueue, Set<number>>();
          const result = await target.transaction(
            (tx) =>
              run(
                withPostCommitWake(tx, (dates, queue) => {
                  const queued = times.get(queue) ?? new Set<number>();
                  for (const at of dates) queued.add(at.getTime());
                  times.set(queue, queued);
                })
              ),
            config
          );
          for (const queue of WAKE_QUEUES) {
            const queued = times.get(queue);
            if (queued?.size)
              committed(
                [...queued].sort((a, b) => a - b).map((at) => new Date(at)),
                queue
              );
          }
          return result;
        };
        return transaction;
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  collectors.set(proxy, committed);
  return proxy;
}

/** Register after-response publication. Delivery is durable already; a
 * publication failure must not turn the successful mutation into an error. */
export function afterCommitWake(
  wake: Wakeup,
  defer: (work: () => Promise<void>) => void,
  errors: ErrorReporter
): Committed {
  const report = () =>
    errors.report(new Error("Outbox wake-up publication failed"), {
      where: "outbox.wake",
    });
  return (times, queue) => {
    try {
      defer(async () => {
        try {
          // The consumer will find and signal the next due delivery, so
          // publishing the earliest due time is enough for this commit.
          const earliest = times[0];
          if (earliest) await ring(wake, earliest, queue);
        } catch {
          report();
          await errors.flush();
        }
      });
    } catch {
      // No Next request context, or registration itself failed. The nightly
      // recovery rechecks pending rows, including those due in the future.
      report();
    }
  };
}
