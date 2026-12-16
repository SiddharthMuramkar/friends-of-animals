import { getTranslations } from "next-intl/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { consentCompetition } from "@/server/modules/consent/testing";
import {
  confirmedChild,
  submittedImage,
} from "@/server/modules/entries/testing";
import { signedInWith } from "@/server/modules/judging/testing";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "@/server/modules/verification/testing";
import { StorageNotConfiguredError } from "@/server/ports/storage";
import { createHarness } from "@/test/harness";

import { socialExportResponse } from "../../_lib/response";
import { GET } from "./route";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function creditLine(name: string) {
  const t = await getTranslations("socialExport");
  return t("creditDownload", { name });
}

describe("GET /api/admin/social-export/[id]/[kind]", () => {
  it("sends Referrer-Policy: no-referrer on 404 and 403 responses from the route handler", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/foa");
    const request = new Request(
      "https://foa.example.test/api/admin/social-export/01938a00-0000-7000-8000-000000000001/image"
    );

    const invalidKind = await GET(request, {
      params: Promise.resolve({
        id: "01938a00-0000-7000-8000-000000000001",
        kind: "other",
      }),
    });
    expect(invalidKind.status).toBe(404);
    expect(invalidKind.headers.get("referrer-policy")).toBe("no-referrer");
    expect(invalidKind.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0"
    );

    const forbidden = await GET(request, {
      params: Promise.resolve({
        id: "01938a00-0000-7000-8000-000000000001",
        kind: "image",
      }),
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("referrer-policy")).toBe("no-referrer");
    expect(forbidden.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0"
    );
  });

  it("sends Referrer-Policy: no-referrer on 302 image redirects, caption downloads, and error responses", async () => {
    const h = await createHarness();
    const competition = await consentCompetition(h, { fee: 0n });
    const family = await confirmedChild(h, { competition });
    const code = await submittedImage(h, family);
    await h.drain();
    const entryId = await entryIdOf(h, code);
    await closeSubmissions(h);
    expect(
      await h.as(await signedInVerifier(h)).verifyEntry({ entryId })
    ).toMatchObject({ ok: true });

    const curator = h.as(
      await signedInWith(h, {
        role: "content_manager",
        scope: { type: "global" },
      })
    );
    const guardian = h.as(family.actor);
    const target = { childId: family.childId, competitionId: competition.id };
    expect(
      await guardian.giveChildConsent({
        ...target,
        purpose: "public_display",
        documentId: competition.guardianDocuments.public_display!,
      })
    ).toMatchObject({ ok: true });
    expect(
      await guardian.giveChildConsent({
        ...target,
        purpose: "social_media",
        documentId: competition.guardianDocuments.social_media!,
      })
    ).toMatchObject({ ok: true });

    const picked = await curator.pickGalleryEntry({ entryId });
    if (!picked.ok) throw new Error(picked.error);
    expect(
      await curator.editGalleryItem({
        itemId: picked.itemId,
        title: "A dog and a cup of tea",
        story: "Kindness can be quiet.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    expect(
      await curator.publishGalleryItem({ itemId: picked.itemId })
    ).toMatchObject({ ok: true });

    const queued = await curator.queueSocialExport({ itemId: picked.itemId });
    if (!queued.ok) throw new Error(queued.error);

    // Before the stamped image renders -> 409 stamp_pending.
    const pending = await socialExportResponse({
      id: queued.exportId,
      kind: "image",
      resolve: () =>
        curator.getSocialExportDownload({ exportId: queued.exportId }),
      creditLine,
    });
    expect(pending.status).toBe(409);
    expect(pending.headers.get("referrer-policy")).toBe("no-referrer");

    await h.drain();

    // Ready image download -> 302 redirect to signed URL with Referrer-Policy: no-referrer.
    const redirect = await socialExportResponse({
      id: queued.exportId,
      kind: "image",
      resolve: () =>
        curator.getSocialExportDownload({ exportId: queued.exportId }),
      creditLine,
    });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toMatch(
      /^https:\/\/storage\.fake\.test\//
    );
    expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
    expect(redirect.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0"
    );
    expect(redirect.headers.get("cdn-cache-control")).toBe("no-store");
    expect(redirect.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    // Caption download -> 200 text attachment with Referrer-Policy: no-referrer.
    const caption = await socialExportResponse({
      id: queued.exportId,
      kind: "caption",
      resolve: () =>
        curator.getSocialExportDownload({ exportId: queued.exportId }),
      creditLine,
    });
    expect(caption.status).toBe(200);
    expect(caption.headers.get("referrer-policy")).toBe("no-referrer");
    expect(caption.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8"
    );
    await expect(caption.text()).resolves.toContain("A dog and a cup of tea");

    // Missing export -> 404, unauthorized -> 403, storage unavailable -> 503.
    const missing = await socialExportResponse({
      id: "01938a00-0000-7000-8000-000000000000",
      kind: "image",
      resolve: () =>
        curator.getSocialExportDownload({
          exportId: "01938a00-0000-7000-8000-000000000000",
        }),
      creditLine,
    });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("referrer-policy")).toBe("no-referrer");

    const denied = await socialExportResponse({
      id: queued.exportId,
      kind: "image",
      resolve: () =>
        guardian.getSocialExportDownload({ exportId: queued.exportId }),
      creditLine,
    });
    expect(denied.status).toBe(403);
    expect(denied.headers.get("referrer-policy")).toBe("no-referrer");

    const unavailable = await socialExportResponse({
      id: queued.exportId,
      kind: "image",
      resolve: async () => {
        throw new StorageNotConfiguredError();
      },
      creditLine,
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
