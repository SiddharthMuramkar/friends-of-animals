// A wake-up is only a hint to read the Outbox. No event identity or
// payload leaves the database, and local drains don't require a wake-up.
import type { AppDb } from "../db/app-db";
import type { ErrorReporter } from "../ports/errors";
import { HOSTED_QUEUES, type HostedQueue } from "./queues";

export type Wakeup = (at: Date, queue: HostedQueue) => Promise<void>;
export type WakeSignal = { queue: HostedQueue; at: Date };
type Committed = (signals: readonly WakeSignal[]) => void;

const collectors = new WeakMap<AppDb, Committed>();

/** Record a signal after a successful write. Unwrapped databases (seeds,
 * harnesses, manual drains) never publish anything. */
export function recordWake(db: AppDb, at: Date, queue: HostedQueue): void {
  collectors.get(db)?.([{ queue, at }]);
}

/** Retain one earliest time for each touched queue. Each queue's consumer
 * finds its subsequent due work independently. */
export function earliestWakes(signals: readonly WakeSignal[]): WakeSignal[] {
  return HOSTED_QUEUES.flatMap((queue) => {
    const first = signals
      .filter((s) => s.queue === queue)
      .toSorted((a, b) => a.at.getTime() - b.at.getTime())[0];
    return first ? [first] : [];
  });
}

/** Give each transaction its own collector. Merge a savepoint's signals
 * only after it succeeds, and dispatch only after the root commit. */
export function withPostCommitWake<T extends AppDb>(
  db: T,
  committed: Committed
): T {
  const proxy = new Proxy(db, {
    get(target, property) {
      if (property === "transaction") {
        const transaction: AppDb["transaction"] = async (run, config) => {
          const signals: WakeSignal[] = [];
          const result = await target.transaction(
            (tx) =>
              run(
                withPostCommitWake(tx, (wakes) => {
                  signals.push(...wakes);
                })
              ),
            config
          );
          if (signals.length > 0) committed(earliestWakes(signals));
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
  return (signals) => {
    try {
      defer(async () => {
        const results = await Promise.allSettled(
          earliestWakes(signals).map(async ({ at, queue }) => wake(at, queue))
        );
        // One unavailable topic cannot suppress independent work.
        if (results.some((r) => r.status === "rejected")) {
          report();
          await errors.flush();
        }
      });
    } catch {
      // The nightly recovery rechecks pending rows, including future ones.
      report();
    }
  };
}
