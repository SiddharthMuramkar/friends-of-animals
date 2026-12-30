// The helper's real model: Kimi K3.1 Pro at its highest effort, through
// Vercel's AI Gateway. Vercel's own identity (OIDC) signs the calls, so the
// project's budget applies; AI_GATEWAY_API_KEY is only for runs elsewhere.
//
// Loads under plain Node: relative imports only.

import type { AssistantModel } from "./assistant-model";

export const ASSISTANT_MODEL_ID = "moonshotai/kimi-k3.1-pro";

/**
 * The only hosts a question may go to, first choice first. Measured on
 * Token Pass (served by Wafer) in six runs each: "max" thought for a median
 * of 2360 tokens and "high" for 912, so "max effort" is true there. Other
 * hosts accept the word and may ignore it. Before adding one, run the same
 * comparison on it and check that it keeps nothing and trains on nothing:
 * the helper tells people both.
 */
export const ASSISTANT_HOSTS = ["token-pass", "wafer"];

export function gatewayOptions(user: string) {
  return {
    gateway: {
      only: ASSISTANT_HOSTS,
      order: ASSISTANT_HOSTS,
      zeroDataRetention: true,
      disallowPromptTraining: true,
      user,
      tags: ["feature:helper"],
    },
  };
}

export function gatewayAssistantModel({
  apiKey,
}: {
  apiKey?: string | undefined;
}): AssistantModel {
  return {
    ready: true,
    async *answer(run) {
      const [{ createGateway }, { runAssistantLoop }] = await Promise.all([
        import("ai"),
        import("./assistant-model-loop"),
      ]);
      // No `models` list: another model must never answer in its name.
      const model = createGateway(apiKey ? { apiKey } : {})(ASSISTANT_MODEL_ID);
      yield* runAssistantLoop(model, run, {
        providerOptions: gatewayOptions(run.user),
      });
    },
  };
}
