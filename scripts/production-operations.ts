import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  ProductionAppLoginError,
  runProductionOperation,
} from "../src/server/access/production-operations";
import { directTls } from "../src/server/db/database-url";
import * as schema from "../src/server/db/schema";
import { errorSummaryForLogs } from "../src/server/errors";
import { systemClock } from "../src/server/ports/clock";
import {
  parseProductionOperation,
  ProductionOperationsConfigError,
} from "./production-operations-config";

try {
  if (process.argv.length !== 2)
    throw new ProductionOperationsConfigError(
      "Production operations accept only protected workflow inputs."
    );
  const { url, database, operation } = parseProductionOperation(process.env);
  const client = postgres(url, {
    ...directTls(url),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => {},
  });
  try {
    const outcome = await runProductionOperation(
      { db: drizzle({ client, schema }), database, clock: systemClock },
      operation
    );
    switch (outcome) {
      case "target-verified":
        console.log("Production app target verified.");
        break;
      case "bootstrap-rolled-back":
        console.log("First-admin bootstrap dry run rolled back.");
        break;
      case "first-admin-created":
        console.log("First super admin created.");
        break;
      case "first-admin-exists":
        console.error(
          "First-admin bootstrap refused because a global super admin exists."
        );
        process.exitCode = 1;
        break;
      case "recovery-target-not-found":
        console.error(
          "Recovery refused because the target is not a global super admin."
        );
        process.exitCode = 1;
        break;
      case "recovery-rolled-back":
        console.log("Second-factor recovery dry run rolled back.");
        break;
      case "factors-reset":
        console.log(
          "Super-admin second factors reset. Previous Sessions ended."
        );
        break;
    }
  } finally {
    await client.end({ timeout: 5 });
  }
} catch (error) {
  console.error(
    error instanceof ProductionOperationsConfigError ||
      error instanceof ProductionAppLoginError
      ? error.message
      : `Production operation failed: ${errorSummaryForLogs(error)}.`
  );
  process.exitCode = 1;
}
