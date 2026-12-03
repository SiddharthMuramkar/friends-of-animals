import type { AppEnv } from "../../../lib/site";
import type { AppDb } from "../../db/app-db";
import { childRouteActive } from "../consent/child-route-settings";
import { INDIVIDUAL_CHILD_ROUTE } from "../consent/domain/child-route-settings";

export function guardianFlowsActive(
  db: AppDb,
  appEnv: AppEnv,
  lock?: "share"
): Promise<boolean> {
  return childRouteActive(db, appEnv, INDIVIDUAL_CHILD_ROUTE, lock);
}
