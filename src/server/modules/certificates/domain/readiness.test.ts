import { describe, expect, it } from "vitest";
import { certificateReadiness } from "./readiness";

const signed = { name: "A. Signatory", title: "Secretary" };
const unsigned = { name: "", title: "" };
const production = {
  appEnv: "production",
  baseUrl: "https://friendsofanimals.dev",
  keyPrefix: "",
  signatory: signed,
};

describe("certificate readiness", () => {
  it("is ready in production with storage, the real HTTPS address and a signatory", () => {
    expect(certificateReadiness(production)).toEqual({
      ready: true,
      baseUrl: "https://friendsofanimals.dev",
      signatory: { ...signed, sample: false },
    });
  });

  it.each([
    ["storage", { keyPrefix: null }],
    ["address", { baseUrl: "https://foa.vercel.app" }],
    ["address", { baseUrl: "http://friendsofanimals.dev" }],
    ["address", { baseUrl: "" }],
    ["signatory", { signatory: unsigned }],
    ["signatory", { signatory: { name: "A. Signatory", title: " " } }],
    ["processing", { processing: false }],
  ] as const)("waits for the %s in production", (waitingFor, change) => {
    expect(certificateReadiness({ ...production, ...change })).toEqual({
      ready: false,
      waitingFor,
    });
  });

  it("prints the marked sample signatory outside production", () => {
    expect(
      certificateReadiness({
        appEnv: "local",
        baseUrl: "http://localhost:3000",
        keyPrefix: "local/",
        signatory: unsigned,
      })
    ).toMatchObject({
      ready: true,
      baseUrl: "http://localhost:3000",
      signatory: { name: "Sample signatory", sample: true },
    });
  });
});
