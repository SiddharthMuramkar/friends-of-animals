import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";

import { Illustration } from "@/components/art/illustration";
import { as, currentActor } from "@/server/app";
import { hasSessionCookie } from "@/server/identity/session-cookie";

import { loadAssistantAccess } from "./access";
import { HelperMount } from "./helper-mount";

/** Staff see the helper first, before it opens to everyone. */
async function isStaff(): Promise<boolean> {
  const actor = await currentActor();
  if (actor.kind !== "user") return false;
  const { dashboards } = await as(actor).myAccess();
  return dashboards.some(({ area }) => area === "admin");
}

/**
 * Shows the helper to people who may use it. The session cookie's presence
 * is enough here: public pages never refresh a session, so asking for a
 * live one would hide the helper mid-visit. Every question is checked
 * against the live session by its own route.
 */
async function HelperForSession() {
  await connection();
  if (!hasSessionCookie(await headers())) return null;
  const access = await loadAssistantAccess();
  if (access === "off") return null;
  if (access === "staff" && !(await isStaff())) return null;
  // Drawn here, so the browser never loads the art registry.
  return (
    <HelperMount
      bird={<Illustration id="sticker-common-myna" sizes="4rem" decorative />}
    />
  );
}

export function HelperSlot() {
  return (
    <Suspense fallback={null}>
      <HelperForSession />
    </Suspense>
  );
}
