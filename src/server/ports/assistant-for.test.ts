import { describe, expect, it, vi } from "vitest";

import { assistantModelFor, assistantWebSearchFor } from "./assistant-for";
import { unconfiguredAssistantModel } from "./assistant-model";
import { fakeAssistantModel } from "./assistant-model-fake";
import { gatewayAssistantModel } from "./assistant-model-gateway";

vi.mock("./assistant-model-gateway", { spy: true });

const KEY = "synthetic-key";

describe("which model answers", () => {
  it.each(["local", "ci"] as const)(
    "is the fake in %s, even with a key",
    (APP_ENV) => {
      expect(assistantModelFor({ APP_ENV })).toBe(fakeAssistantModel);
      expect(
        assistantModelFor({ APP_ENV, AI_GATEWAY_API_KEY: KEY, VERCEL: "1" })
      ).toBe(fakeAssistantModel);
      expect(assistantModelFor({ APP_ENV, HELPER_LIVE: "1" })).toBe(
        fakeAssistantModel
      );
    }
  );

  it("is the real one only when someone asked for paid answers", () => {
    expect(
      assistantModelFor({
        APP_ENV: "local",
        AI_GATEWAY_API_KEY: KEY,
        HELPER_LIVE: "1",
      })
    ).not.toBe(fakeAssistantModel);
  });

  it("in production is never the fake", () => {
    const APP_ENV = "production";
    expect(assistantModelFor({ APP_ENV })).toBe(unconfiguredAssistantModel);
    for (const env of [{ VERCEL: "1" }, { AI_GATEWAY_API_KEY: KEY }]) {
      const model = assistantModelFor({ APP_ENV, ...env });
      expect(model.ready).toBe(true);
      expect(model).not.toBe(fakeAssistantModel);
    }
  });
});

describe("who signs the calls", () => {
  it("is the project itself on Vercel, even with a key set, so its budget counts them", () => {
    const APP_ENV = "production";
    assistantModelFor({ APP_ENV, VERCEL: "1", AI_GATEWAY_API_KEY: KEY });
    expect(gatewayAssistantModel).toHaveBeenLastCalledWith({});
    assistantModelFor({ APP_ENV, AI_GATEWAY_API_KEY: KEY });
    expect(gatewayAssistantModel).toHaveBeenLastCalledWith({ apiKey: KEY });
  });
});

describe("web search", () => {
  it("needs its key, and production or a paid run", () => {
    expect(assistantWebSearchFor({ APP_ENV: "production" })).toBeNull();
    expect(
      assistantWebSearchFor({ APP_ENV: "local", PARALLEL_API_KEY: KEY })
    ).toBeNull();
    expect(
      assistantWebSearchFor({ APP_ENV: "production", PARALLEL_API_KEY: KEY })
    ).not.toBeNull();
  });
});
