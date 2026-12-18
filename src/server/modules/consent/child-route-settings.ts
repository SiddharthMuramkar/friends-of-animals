import { eq } from "drizzle-orm";

import type { AppEnv } from "../../../lib/site";
import type { AppDb } from "../../db/app-db";
import { setting } from "../../db/schema";
import {
  defaultChildRouteEnabled,
  INDIVIDUAL_CHILD_ROUTE,
  type ChildRouteSetting,
} from "./domain/child-route-settings";
import { latestDocument } from "./repository";

export async function childRouteDocumentsPublished(
  db: AppDb,
  key: ChildRouteSetting
): Promise<boolean> {
  if (key !== INDIVIDUAL_CHILD_ROUTE) {
    return (
      (await latestDocument(db, "school_participation_declaration")) !== null
    );
  }
  const [participation, display] = await Promise.all([
    latestDocument(db, "participation"),
    latestDocument(db, "public_display"),
  ]);
  return participation !== null && display !== null;
}

/** Read fresh. In a transaction, keep the decision stable through the write. */
export async function childRouteActive(
  db: AppDb,
  appEnv: AppEnv,
  key: ChildRouteSetting,
  lock?: "share"
): Promise<boolean> {
  const query = db
    .select({ value: setting.value, signOffIssue: setting.signOffIssue })
    .from(setting)
    .where(eq(setting.key, key));
  const [configured] = await (lock ? query.for(lock) : query);
  if (!configured) return defaultChildRouteEnabled(appEnv);
  if (configured.value !== true) return false;
  if (appEnv !== "production") return true;
  return (
    configured.signOffIssue !== null &&
    configured.signOffIssue > 0 &&
    (await childRouteDocumentsPublished(db, key))
  );
}
