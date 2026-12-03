import { sql } from "drizzle-orm";

import { bootstrapSuperAdmin } from "../src/server/access/bootstrap";
import type { DbWithClock } from "../src/server/db/app-db";
import { DATABASE_LOGINS } from "../src/server/db/database-url";
import { ledgerAccount, userRole } from "../src/server/db/schema";
import { SEEDED_ACCOUNTS } from "../src/server/modules/ledger/domain/chart";
import { RehearsalBootstrapError } from "./rehearsal-bootstrap-config";

class RollbackDryRun extends Error {}

// SQL migrations populate these configuration tables before any rehearsal data.
const MIGRATION_CONFIGURATION = [
  "ledger_account",
  "message_route",
  "message_template",
];

export async function bootstrapRehearsalStaff(
  { db, clock }: DbWithClock,
  {
    database,
    staffEmail,
    apply,
  }: { database: string; staffEmail: string; apply: boolean }
): Promise<"applied" | "rolled back"> {
  try {
    return await db.transaction(async (tx): Promise<"applied"> => {
      const [role] = await tx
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
      if (role?.permitted !== true) {
        throw new RehearsalBootstrapError(
          "Rehearsal bootstrap requires the restricted app login."
        );
      }

      await tx.execute(sql`set local statement_timeout = '10s'`);
      await tx.execute(sql`set local row_security = off`);
      await tx.execute(sql`lock table ${userRole} in share row exclusive mode`);
      // The database is still offline from Preview. The user_role lock also
      // serializes competing fixture commands through the normal grant path.
      const tables = await tx
        .select({ name: sql<string>`tablename` })
        .from(sql`pg_catalog.pg_tables`)
        .where(sql`schemaname = 'public'`);
      const applicationRows = tables
        .filter(({ name }) => !MIGRATION_CONFIGURATION.includes(name))
        .map(
          ({ name }) =>
            sql`exists (select 1 from public.${sql.identifier(name)})`
        );
      const [data] = await tx
        .select({
          present: sql<boolean>`${sql.join(applicationRows, sql` or `)}`,
        })
        .from(sql`(values (1)) as check_application_rows`);
      const accounts = await tx
        .select({
          code: ledgerAccount.code,
          name: ledgerAccount.name,
          kind: ledgerAccount.kind,
          isSystem: ledgerAccount.isSystem,
          publicGroup: ledgerAccount.publicGroup,
          isActive: ledgerAccount.isActive,
          publicLabel: ledgerAccount.publicLabel,
        })
        .from(ledgerAccount);
      const seededAccounts = new Map(
        SEEDED_ACCOUNTS.map((account) => [account.code, account])
      );
      const changedChart =
        accounts.length !== SEEDED_ACCOUNTS.length ||
        accounts.some((account) => {
          const expected = seededAccounts.get(account.code);
          return (
            !expected ||
            !account.isActive ||
            account.publicLabel !== null ||
            account.name !== expected.name ||
            account.kind !== expected.kind ||
            account.isSystem !== expected.isSystem ||
            account.publicGroup !== expected.publicGroup
          );
        });
      if (data?.present !== false || changedChart) {
        throw new RehearsalBootstrapError(
          "The rehearsal database already has application data."
        );
      }

      const result = await bootstrapSuperAdmin(
        { db: tx, clock },
        {
          email: staffEmail,
          name: "Synthetic rehearsal administrator",
        }
      );
      if (!result.ok)
        throw new RehearsalBootstrapError(
          "The rehearsal database already has application data."
        );
      if (!apply) throw new RollbackDryRun();
      return "applied";
    });
  } catch (error) {
    if (error instanceof RollbackDryRun) return "rolled back";
    throw error;
  }
}
