import { sql } from "drizzle-orm";
import type { DbWithClock } from "../db/app-db";
import { DATABASE_LOGINS } from "../db/database-url";
import { bootstrapSuperAdmin } from "./bootstrap";

export type FirstAdminOperation =
  | { kind: "preflight" }
  | { kind: "bootstrap-first-admin"; dryRun: boolean; email: string };

type FirstAdminOutcome =
  | "target-verified"
  | "bootstrap-rolled-back"
  | "first-admin-exists"
  | "first-admin-created";

export class ProductionAppLoginError extends Error {
  override name = "ProductionAppLoginError";
  constructor() {
    super("Production requires the confirmed restricted app connection.");
  }
}

class RollBackFirstAdmin extends Error {}

/**
 * Perform the role check in the same transaction as the operation.
 * Dry run exercises the real grant and audit, then rolls back every write.
 */
export async function runProductionFirstAdmin(
  { db, clock, database }: DbWithClock & { database: string },
  operation: FirstAdminOperation
): Promise<FirstAdminOutcome> {
  try {
    return await db.transaction(
      async (tx) => {
        const [row] = await tx
          .select({
            permitted: sql<boolean>`
              current_user = ${DATABASE_LOGINS.app}
              and session_user = ${DATABASE_LOGINS.app}
              and current_database() = ${database}
              and not pg_catalog.has_schema_privilege('public', 'CREATE')
              and not pg_catalog.pg_has_role('pg_database_owner', 'USAGE')
              and exists (
                select 1 from pg_catalog.pg_roles
                where rolname = current_user
                  and not (rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication)
              )
            `,
          })
          .from(sql`(values (1)) as check_connection`);
        if (row?.permitted !== true) throw new ProductionAppLoginError();

        if (operation.kind === "preflight") return "target-verified";
        const result = await bootstrapSuperAdmin(
          { db: tx, clock },
          { email: operation.email, name: "FOA super admin" }
        );
        if (!result.ok) return "first-admin-exists";
        if (operation.dryRun) throw new RollBackFirstAdmin();
        return "first-admin-created";
      },
      {
        accessMode: operation.kind === "preflight" ? "read only" : "read write",
      }
    );
  } catch (error) {
    if (error instanceof RollBackFirstAdmin) return "bootstrap-rolled-back";
    throw error;
  }
}
