// The helper: a signed-in person's guide to the site.

import { authorize } from "../../access/can";
import type { UseCaseContext } from "../../use-cases";
import type { AssistantAccess } from "./access";
import { siteCapabilities } from "./site-capabilities";

/** Who the helper is open to now. */
async function assistantAccess(ctx: UseCaseContext): Promise<AssistantAccess> {
  await authorize(ctx, "assistant.read-access");
  return ctx.settings.get("assistant.access");
}

export const assistantUseCases = (ctx: UseCaseContext) => ({
  assistantAccess: () => assistantAccess(ctx),
  siteCapabilities: () => siteCapabilities(ctx),
});
