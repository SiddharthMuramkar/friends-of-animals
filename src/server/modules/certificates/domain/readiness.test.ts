import { describe, expect, it } from "vitest";
import {
  certificateReadiness,
  type CertificateReadinessFacts,
} from "./readiness";

const signatory = { name: "A. Signatory", title: "Secretary" };
const production: CertificateReadinessFacts = {
  appEnv: "production",
  baseUrl: "https://friendsofanimals.dev",
  storage: true,
  renderer: true,
  signatory,
};

describe("certificate readiness", () => {
  it("is ready in production with the real address, storage, the renderer and a signatory", () => {
    expect(certificateReadiness(production)).toEqual({
      ready: true,
      baseUrl: "https://friendsofanimals.dev",
    });
  });

  it.each([
    ["address", { baseUrl: undefined }],
    ["address", { baseUrl: "" }],
    ["address", { baseUrl: "https://foa.vercel.app" }],
    ["address", { baseUrl: "http://friendsofanimals.dev" }],
    ["storage", { storage: false }],
    ["renderer", { renderer: false }],
    ["signatory", { signatory: undefined }],
  ] as const)("waits for the %s in production", (wait, change) => {
    expect(certificateReadiness({ ...production, ...change })).toEqual({
      ready: false,
      waits: [wait],
    });
  });

  it("lists every reason, in the order the renderer checks them", () => {
    expect(
      certificateReadiness({
        appEnv: "production",
        baseUrl: "https://foa.vercel.app",
        storage: false,
        renderer: false,
        signatory: undefined,
      })
    ).toEqual({
      ready: false,
      waits: ["address", "storage", "renderer", "signatory"],
    });
  });

  it("never reports what the caller can't know", () => {
    expect(
      certificateReadiness({
        ...production,
        storage: undefined,
        renderer: undefined,
      })
    ).toEqual({ ready: true, baseUrl: "https://friendsofanimals.dev" });
  });

  it("accepts any address and the sample signatory outside production", () => {
    expect(
      certificateReadiness({
        appEnv: "local",
        baseUrl: "http://localhost:3000",
        storage: true,
        renderer: true,
        signatory: undefined,
      })
    ).toEqual({ ready: true, baseUrl: "http://localhost:3000" });
    expect(
      certificateReadiness({
        appEnv: "ci",
        baseUrl: undefined,
        storage: true,
        renderer: true,
        signatory: undefined,
      })
    ).toEqual({ ready: false, waits: ["address"] });
  });
});
