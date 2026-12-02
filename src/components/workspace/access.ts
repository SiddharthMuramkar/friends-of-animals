import "server-only";

import { cache } from "react";

import { as, currentActor, type UseCases } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";

/** Next logs render errors; a failed grants query must not expose its values. */
export async function readWorkspaceAccess(read: UseCases["myAccess"]) {
  try {
    return await read();
  } catch (error) {
    throw new Error(
      `Workspace access lookup failed: ${errorSummaryForLogs(error)}`
    );
  }
}

/** React's cache is request-local: dashboard and layout can share the same
 * session and grants read without caching access across requests. */
export const getWorkspaceAccess = cache(async () => {
  const actor = await currentActor();
  return actor.kind === "user"
    ? { actor, access: await readWorkspaceAccess(as(actor).myAccess) }
    : null;
});
