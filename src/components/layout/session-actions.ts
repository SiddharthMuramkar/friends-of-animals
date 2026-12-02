"use server";

import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";

/** Sign out only this browser's session, determined on the server. */
export async function signOutCurrentSessionAction(): Promise<void> {
  const actor = await currentActor();
  if (actor.kind === "user") {
    await as(actor).signOutSession({ sessionId: actor.sessionId });
  }
  redirect(ROUTES.signIn.path);
}
