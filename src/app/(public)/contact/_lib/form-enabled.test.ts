import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { notFound } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runWithApp } from "@/server/app";
import {
  BUILD_SHELL_LIFE,
  FAILED_READ_SHELL_LIFE,
} from "@/server/modules/cms/cached";
import { CONTACT_FORM_TAG } from "@/server/modules/contact/domain/form-setting";
import { createHarness } from "@/test/harness";

import {
  loadContactFormEnabled,
  loadPublishedContactFormEnabled,
} from "./form-enabled";

const cacheLife = vi.fn();
const cacheTag = vi.fn();

vi.mock("next/cache", () => ({
  cacheLife: (...args: unknown[]) => cacheLife(...args),
  cacheTag: (...args: unknown[]) => cacheTag(...args),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cacheLife.mockReset();
  cacheTag.mockReset();
});

describe("loadContactFormEnabled", () => {
  it("reads contact.formEnabled in production (closed by default, open once flipped) and caches under CONTACT_FORM_TAG for hours", async () => {
    const h = await createHarness({ appEnv: "production" });

    await expect(runWithApp(h, () => loadContactFormEnabled())).resolves.toBe(
      false
    );
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith("hours");

    cacheTag.mockReset();
    cacheLife.mockReset();
    await h.settings.set("contact.formEnabled", true);

    await expect(runWithApp(h, () => loadContactFormEnabled())).resolves.toBe(
      true
    );
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith("hours");
  });

  it("fails closed with FAILED_READ_SHELL_LIFE when the database read fails", async () => {
    const h = await createHarness({ appEnv: "production" });
    vi.spyOn(h.deps.settings, "get").mockRejectedValueOnce(
      new Error("connection refused")
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(runWithApp(h, () => loadContactFormEnabled())).resolves.toBe(
      false
    );
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith(FAILED_READ_SHELL_LIFE);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.[0]).toContain(
      "Contact page: could not read contact.formEnabled:"
    );
  });

  it("rethrows Next.js control-flow errors instead of swallowing them", async () => {
    const h = await createHarness({ appEnv: "production" });
    vi.spyOn(h.deps.settings, "get").mockImplementationOnce(() => {
      notFound();
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(runWithApp(h, () => loadContactFormEnabled())).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK"
    );
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("loadPublishedContactFormEnabled", () => {
  it("returns null with BUILD_SHELL_LIFE during next build without touching the database", async () => {
    const h = await createHarness({ appEnv: "production" });
    const get = vi.spyOn(h.deps.settings, "get");
    vi.stubEnv("NEXT_PHASE", PHASE_PRODUCTION_BUILD);

    await expect(
      runWithApp(h, () => loadPublishedContactFormEnabled())
    ).resolves.toBeNull();
    expect(cacheLife).toHaveBeenCalledWith(BUILD_SHELL_LIFE);
    expect(cacheTag).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it("reads contact.formEnabled in production (closed by default, open once flipped) and caches under CONTACT_FORM_TAG with max life", async () => {
    const h = await createHarness({ appEnv: "production" });

    await expect(
      runWithApp(h, () => loadPublishedContactFormEnabled())
    ).resolves.toBe(false);
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith("max");

    cacheTag.mockReset();
    cacheLife.mockReset();
    await h.settings.set("contact.formEnabled", true);

    await expect(
      runWithApp(h, () => loadPublishedContactFormEnabled())
    ).resolves.toBe(true);
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith("max");
  });

  it("returns null with FAILED_READ_SHELL_LIFE when the database read fails", async () => {
    const h = await createHarness({ appEnv: "production" });
    vi.spyOn(h.deps.settings, "get").mockRejectedValueOnce(
      new Error("connection refused")
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      runWithApp(h, () => loadPublishedContactFormEnabled())
    ).resolves.toBeNull();
    expect(cacheTag).toHaveBeenCalledWith(CONTACT_FORM_TAG);
    expect(cacheLife).toHaveBeenCalledWith(FAILED_READ_SHELL_LIFE);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.[0]).toContain(
      "Contact page: the static shell could not read contact.formEnabled:"
    );
  });

  it("rethrows Next.js control-flow errors instead of swallowing them", async () => {
    const h = await createHarness({ appEnv: "production" });
    vi.spyOn(h.deps.settings, "get").mockImplementationOnce(() => {
      notFound();
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      runWithApp(h, () => loadPublishedContactFormEnabled())
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK");
    expect(logged).not.toHaveBeenCalled();
  });
});
