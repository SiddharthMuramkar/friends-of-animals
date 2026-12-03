// A wake-up is only a hint to read the Outbox. No event identity or
// payload leaves the database, and local drains don't require a wake-up.
import type { AppDb } from "../db/app-db";
import type { ErrorReporter } from "../ports/errors";

export type Wakeup = (at: Date) => Promise<void>;
type Committed = (times: readonly Date[]) => void;

const collectors = new WeakMap<AppDb, Committed>();

/** Record a signal after a successful write. Unwrapped databases (seeds,
 * harnesses, manual drains) never publish anything. */
export function recordWake(db: AppDb, at: Date): void {
  collectors.get(db)?.([at]);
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
          const times = new Set<number>();
          const result = await target.transaction(
            (tx) =>
              run(
                withPostCommitWake(tx, (dates) => {
                  for (const at of dates) times.add(at.getTime());
                })
              ),
            config
          );
          if (times.size > 0) {
            committed(
              [...times].sort((a, b) => a - b).map((at) => new Date(at))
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
  return (times) => {
    try {
      defer(async () => {
        try {
          // The consumer will find and signal the next due delivery, so
          // publishing the earliest due time is enough for this commit.
          const earliest = times[0];
          if (earliest) await wake(earliest);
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
