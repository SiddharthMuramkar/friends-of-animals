import type { AppEnv } from "../../../../lib/site";

export const INDIVIDUAL_CHILD_ROUTE = "children.individualEnabled";
export const SCHOOL_CHILD_ROUTE = "children.schoolConsentEnabled";

export type ChildRouteSetting =
  | typeof INDIVIDUAL_CHILD_ROUTE
  | typeof SCHOOL_CHILD_ROUTE;

export function isChildRouteSetting(key: string): key is ChildRouteSetting {
  return key === INDIVIDUAL_CHILD_ROUTE || key === SCHOOL_CHILD_ROUTE;
}

export function defaultChildRouteEnabled(appEnv: AppEnv): boolean {
  return appEnv === "local";
}
