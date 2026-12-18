import "server-only";

import { notFound } from "next/navigation";

import { adminAdoptionApplicationPath } from "@/lib/app-routes";
import type { Actor } from "@/server/actor";
import type { App } from "@/server/app";
import type { CoordinatorApplicationView } from "@/server/modules/adoption/applications";

import { adminCall } from "../../../_lib/boundary";

/**
 * Loads one adoption application for `/admin/adoptions/[id]`.
 *
 * - Missing or unauthorized UUIDs are refused by the use case and return
 *   `null` so the page shows `<AdminDenied />` identically for both.
 * - Syntactically invalid IDs fail schema validation before any DB lookup
 *   and call `notFound()`.
 */
export async function loadAdminAdoptionApplication(
  app: Pick<App, "as">,
  actor: Actor,
  applicationId: string
): Promise<CoordinatorApplicationView | null> {
  const loaded = await adminCall(
    () => app.as(actor).getAdoptionApplication({ applicationId }),
    adminAdoptionApplicationPath(applicationId)
  );
  if (!loaded.ok) return null;
  if ("ok" in loaded.value) notFound();
  return loaded.value;
}
