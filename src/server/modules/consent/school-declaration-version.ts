import { sql } from "drizzle-orm";

import type { AppDb } from "../../db/app-db";

export const SCHOOL_DECLARATION_PURPOSE = "school_participation_declaration";

/** Serialize publishing a school declaration with reads that authorize progress. */
export async function lockSchoolDeclarationVersion(
  tx: AppDb,
  mode: "read" | "publish"
): Promise<void> {
  await tx.execute(
    mode === "read"
      ? sql`select pg_advisory_xact_lock_shared(362, 1)`
      : sql`select pg_advisory_xact_lock(362, 1)`
  );
}
