// Which model and web search the helper uses, from the environment alone:
//
//   APP_ENV      gateway credential      HELPER_LIVE   model
//   production   on Vercel               any           Kimi through the gateway
//   production   elsewhere, a key        any           Kimi through the gateway
//   production   none                    any           none: help cards only
//   other        a key                   1             Kimi through the gateway
//   other        anything else                         the fake
//
// A key in someone's .env file never spends money by itself: outside
// production HELPER_LIVE=1 says so on purpose, for the paid quality test.
// Web search follows the same rule, and is absent without its own key.
//
// Loads under plain Node: relative imports only.

import {
  unconfiguredAssistantModel,
  type AssistantModel,
} from "./assistant-model";
import { fakeAssistantModel } from "./assistant-model-fake";
import { gatewayAssistantModel } from "./assistant-model-gateway";
import type { AssistantWebSearch } from "./assistant-web-search";
import { parallelWebSearch } from "./assistant-web-search-parallel";

export type AssistantEnv = {
  APP_ENV: "local" | "ci" | "production";
  VERCEL?: string | undefined;
  AI_GATEWAY_API_KEY?: string | undefined;
  PARALLEL_API_KEY?: string | undefined;
  HELPER_LIVE?: string | undefined;
};

function isLive(env: AssistantEnv): boolean {
  return env.APP_ENV === "production" || env.HELPER_LIVE === "1";
}

export function assistantModelFor(env: AssistantEnv): AssistantModel {
  const { AI_GATEWAY_API_KEY: apiKey } = env;
  if (env.APP_ENV === "production") {
    // On Vercel the project's own identity signs the calls, even with a key
    // set: only those count towards the budget the owner gives the project.
    if (env.VERCEL === "1") return gatewayAssistantModel({});
    return apiKey
      ? gatewayAssistantModel({ apiKey })
      : unconfiguredAssistantModel;
  }
  return isLive(env) && apiKey
    ? gatewayAssistantModel({ apiKey })
    : fakeAssistantModel;
}

export function assistantWebSearchFor(
  env: AssistantEnv
): AssistantWebSearch | null {
  const { PARALLEL_API_KEY: apiKey } = env;
  return isLive(env) && apiKey ? parallelWebSearch({ apiKey }) : null;
}
