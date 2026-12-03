import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  ProductionAppLoginError,
  runProductionFirstAdmin,
} from "../src/server/access/production-first-admin";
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
    const outcome = await runProductionFirstAdmin(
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
