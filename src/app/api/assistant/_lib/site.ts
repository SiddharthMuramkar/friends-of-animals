import { siteUrl } from "@/env";
import { as, currentActor } from "@/server/app";

import type { Site } from "./helper-requests";

export const thisSite = (): Site => ({
  origin: siteUrl().origin,
  actor: currentActor,
  as,
});
