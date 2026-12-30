import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createProxy } from "@/request-proxy";
import { createApp, type UseCases } from "@/server/app";
import { fileAsset, formRateLimit } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { refreshWorkosCookie, resolveActor } from "@/server/identity/session";
import { openLinkedWorkOSSession } from "@/server/identity/workos-session";
import { formWorld, uploadScan } from "@/server/modules/consent-forms/testing";
import { MEMBER_WRITES_PER_HOUR } from "@/server/modules/public-forms/member-limits";
import { unconfiguredStorage } from "@/server/ports/storage";
import { createHarness } from "@/test/harness";

import {
  checkCompleteRequest,
  completeRequest,
  downloadRequest,
  presignRequest,
  readJson,
  toResponse,
} from "./file-requests";

const PNG = new Uint8Array(1234).fill(7);
const pngUpload = {
  purpose: "test_upload",
  contentType: "image/png",
  sizeBytes: PNG.length,
};

function post(body: string, contentType: string | null = "application/json") {
  return new Request("http://localhost:3000/api/files/presign", {
    method: "POST",
    body,
    headers: contentType ? { "content-type": contentType } : {},
  });
}

function completePost(
  fileId: string,
  {
    origin = "http://localhost:3000",
    contentType = "application/json",
    fetchSite,
  }: {
    origin?: string | null;
    contentType?: string | null;
    fetchSite?: string;
  } = {}
) {
  const headers: Record<string, string> = {};
  if (origin !== null) headers.origin = origin;
  if (contentType !== null) headers["content-type"] = contentType;
  if (fetchSite !== undefined) headers["sec-fetch-site"] = fetchSite;
  return new Request(`http://localhost:3000/api/files/${fileId}/complete`, {
    method: "POST",
    headers,
  });
}

async function world() {
  const h = await createHarness();
  const owner = await h.signIn(await h.seed.member());
  return { h, owner };
}

/** A member's PNG, uploaded and completed. */
async function uploaded() {
  const ctx = await world();
  const { h, owner } = ctx;
  const presigned = await presignRequest(
    h.as(owner),
    await readJson(post(JSON.stringify(pngUpload)))
  );
  const { fileId, uploadUrl, headers } = presigned.body as {
    fileId: string;
    uploadUrl: string;
    headers: Record<string, string>;
  };
  await h.storage.put(uploadUrl, PNG, headers);
  await completeRequest(
    h.as(owner),
    fileId,
    checkCompleteRequest(completePost(fileId))
  );
  return { ...ctx, fileId };
}

/**
 * `useCases`, recording what each files use case is called with, so a test
 * can see what got past the request's validation.
 */
function recording(useCases: UseCases) {
  const calls: [string, unknown][] = [];
  const wrapped: UseCases = {
    ...useCases,
    requestUpload: (input) => {
      calls.push(["requestUpload", input]);
      return useCases.requestUpload(input);
    },
    completeUpload: (input) => {
      calls.push(["completeUpload", input]);
      return useCases.completeUpload(input);
    },
    getFileDownloadUrl: (input) => {
      calls.push(["getFileDownloadUrl", input]);
      return useCases.getFileDownloadUrl(input);
    },
  };
  return { useCases: wrapped, calls };
}

describe("validating each request at the edge", () => {
  it("hands the presign use case only the parsed declaration", async () => {
    const { h, owner } = await world();
    const { useCases, calls } = recording(h.as(owner));

    const response = await presignRequest(
      useCases,
      await readJson(
        post(JSON.stringify({ ...pngUpload, ownerUserId: "someone-else" }))
      )
    );

    expect(response.status).toBe(201);
    expect(calls).toEqual([["requestUpload", pngUpload]]);
  });

  it("answers a declaration of the wrong shape 400 without calling the use case", async () => {
    const h = await createHarness();
    for (const actor of [await h.signIn(await h.seed.member()), h.visitor()]) {
      const { useCases, calls } = recording(h.as(actor));

      expect(
        await presignRequest(
          useCases,
          await readJson(
            post(JSON.stringify({ ...pngUpload, sizeBytes: "12" }))
          )
        )
      ).toEqual({
        status: 400,
        body: { error: "invalid_input", fields: ["sizeBytes"] },
      });
      expect(
        await presignRequest(useCases, await readJson(post("[1]")))
      ).toMatchObject({ status: 400, body: { error: "invalid_input" } });
      expect(calls).toEqual([]);
    }
  });

  it("answers a file id that isn't a UUID 400 without calling the use case", async () => {
    const { h, owner } = await world();
    const { useCases, calls } = recording(h.as(owner));

    for (const answer of [
      await completeRequest(
        useCases,
        "../etc",
        checkCompleteRequest(completePost("../etc"))
      ),
      await downloadRequest(useCases, "x"),
    ]) {
      expect(answer).toEqual({
        status: 400,
        body: { error: "invalid_input", fields: ["fileId"] },
      });
    }
    expect(calls).toEqual([]);
  });
});

describe("readJson", () => {
  it("reads a JSON body", async () => {
    expect(await readJson(post('{"a":1}'))).toEqual({
      ok: true,
      value: { a: 1 },
    });
    expect(
      await readJson(post('{"a":1}', "application/json; charset=utf-8"))
    ).toEqual({ ok: true, value: { a: 1 } });
  });

  it("refuses another content type, which a cross-site form could send", async () => {
    expect(await readJson(post('{"a":1}', "text/plain"))).toEqual({
      ok: false,
      response: { status: 415, body: { error: "json_required" } },
    });
    expect(await readJson(post('{"a":1}', null))).toMatchObject({
      ok: false,
      response: { status: 415 },
    });
  });

  it("refuses a body that isn't JSON", async () => {
    expect(await readJson(post("{"))).toEqual({
      ok: false,
      response: { status: 400, body: { error: "invalid_input", fields: [] } },
    });
  });
});

describe("presignRequest", () => {
  it("answers 201 with the upload URL and headers", async () => {
    const { h, owner } = await world();

    const response = await presignRequest(
      h.as(owner),
      await readJson(post(JSON.stringify(pngUpload)))
    );

    expect(response).toEqual({
      status: 201,
      body: {
        fileId: expect.any(String),
        uploadUrl: expect.stringMatching(/^https:\/\/storage\.fake\.test\//),
        headers: { "Content-Type": "image/png" },
        expiresAt: new Date(h.clock.now().getTime() + 600_000).toISOString(),
      },
    });
  });

  it.each([
    [{ sizeBytes: 11 * 1024 * 1024 }, 413, "too_large"],
    [{ contentType: "text/html" }, 415, "type_not_allowed"],
    [{ sizeBytes: 0 }, 400, "empty"],
    [{ purpose: "avatar" }, 400, "invalid_input"],
  ])(
    "answers a refused declaration %j with %i",
    async (change, status, error) => {
      const { h, owner } = await world();

      const response = await presignRequest(
        h.as(owner),
        await readJson(post(JSON.stringify({ ...pngUpload, ...change })))
      );

      expect(response).toMatchObject({ status, body: { error } });
    }
  );

  it("answers 429 to someone past their hour's uploads", async () => {
    const { h, owner } = await world();
    const ask = async () =>
      presignRequest(
        h.as(owner),
        await readJson(post(JSON.stringify(pngUpload)))
      );
    expect(await ask()).toMatchObject({ status: 201 });
    await h.db
      .update(formRateLimit)
      .set({ count: MEMBER_WRITES_PER_HOUR["file.upload"] });

    expect(await ask()).toEqual({
      status: 429,
      body: { error: "rate_limited" },
    });
  });

  it("answers 403 to a visitor and passes on a body it couldn't read", async () => {
    const h = await createHarness();

    expect(
      await presignRequest(
        h.as(h.visitor()),
        await readJson(post(JSON.stringify(pngUpload)))
      )
    ).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(
      await presignRequest(h.as(h.visitor()), await readJson(post("{")))
    ).toMatchObject({ status: 400 });
  });

  it("answers 503 while storage isn't configured", async () => {
    const { h, owner } = await world();
    const app = createApp({ ...h.deps, storage: unconfiguredStorage });

    expect(
      await presignRequest(
        app.as(owner),
        await readJson(post(JSON.stringify(pngUpload)))
      )
    ).toEqual({ status: 503, body: { error: "storage_unavailable" } });
  });
});

describe("completeRequest", () => {
  it("answers 200 with the file's status, and 409 before the upload", async () => {
    const { h, owner } = await world();
    const presigned = await presignRequest(
      h.as(owner),
      await readJson(post(JSON.stringify(pngUpload)))
    );
    const { fileId, uploadUrl, headers } = presigned.body as {
      fileId: string;
      uploadUrl: string;
      headers: Record<string, string>;
    };

    expect(
      await completeRequest(
        h.as(owner),
        fileId,
        checkCompleteRequest(completePost(fileId))
      )
    ).toEqual({
      status: 409,
      body: { error: "upload_missing" },
    });
    await h.storage.put(uploadUrl, PNG, headers);
    expect(
      await completeRequest(
        h.as(owner),
        fileId,
        checkCompleteRequest(completePost(fileId))
      )
    ).toEqual({
      status: 200,
      body: { fileId, status: "uploaded" },
    });
  });

  it("answers 403 to anyone but the uploader", async () => {
    const { h, fileId } = await uploaded();
    const other = await h.signIn(await h.seed.member());

    expect(
      await completeRequest(
        h.as(other),
        fileId,
        checkCompleteRequest(completePost(fileId))
      )
    ).toEqual({
      status: 403,
      body: { error: "forbidden" },
    });
  });

  it("rejects cross-origin Origin and disallowed Content-Type without calling the use case, and accepts valid same-origin JSON", async () => {
    const { h, owner } = await world();
    const presigned = await presignRequest(
      h.as(owner),
      await readJson(post(JSON.stringify(pngUpload)))
    );
    const { fileId, uploadUrl, headers } = presigned.body as {
      fileId: string;
      uploadUrl: string;
      headers: Record<string, string>;
    };
    await h.storage.put(uploadUrl, PNG, headers);
    const { useCases, calls } = recording(h.as(owner));

    for (const request of [
      completePost(fileId, { origin: "https://evil.example" }),
      completePost(fileId, { origin: null }),
      completePost(fileId, { origin: "null" }),
      completePost(fileId, { origin: "https://localhost:3000" }),
      completePost(fileId, { fetchSite: "cross-site" }),
    ]) {
      expect(
        await completeRequest(useCases, fileId, checkCompleteRequest(request))
      ).toEqual({
        status: 403,
        body: { error: "invalid_origin" },
      });
    }

    for (const contentType of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=---",
      null,
    ]) {
      expect(
        await completeRequest(
          useCases,
          fileId,
          checkCompleteRequest(completePost(fileId, { contentType }))
        )
      ).toEqual({
        status: 415,
        body: { error: "json_required" },
      });
    }
    expect(calls).toEqual([]);

    expect(
      await completeRequest(
        useCases,
        fileId,
        checkCompleteRequest(
          completePost(fileId, {
            contentType: "application/json; charset=utf-8",
            fetchSite: "same-origin",
          })
        )
      )
    ).toEqual({
      status: 200,
      body: { fileId, status: "uploaded" },
    });
    expect(calls).toEqual([["completeUpload", { fileId }]]);
  });
});

describe("downloadRequest", () => {
  it("redirects to a signed URL that serves the file once clean", async () => {
    const { h, owner, fileId } = await uploaded();

    expect(await downloadRequest(h.as(owner), fileId)).toEqual({
      status: 409,
      body: { error: "file_not_ready" },
    });

    await h.db
      .update(fileAsset)
      .set({ status: "clean" })
      .where(eq(fileAsset.id, fileId));

    const response = await downloadRequest(h.as(owner), fileId);

    expect(response).toEqual({ status: 302, location: expect.any(String) });
    expect(await h.storage.get(response.location!)).toMatchObject({
      ok: true,
      bytes: PNG,
    });
  });

  it("answers 409 before the scan, 410 once quarantined, 404 for no file", async () => {
    const { h, fileId } = await uploaded();
    const staff = await h.signIn(await h.seed.superAdmin());

    expect(await downloadRequest(h.as(staff), fileId)).toEqual({
      status: 409,
      body: { error: "file_not_ready" },
    });
    await h.db
      .update(fileAsset)
      .set({ status: "quarantined" })
      .where(eq(fileAsset.id, fileId));
    expect(await downloadRequest(h.as(staff), fileId)).toEqual({
      status: 410,
      body: { error: "file_unavailable" },
    });
    expect(
      await downloadRequest(h.as(staff), "01938a00-0000-7000-8000-000000000000")
    ).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await downloadRequest(h.as(staff), "x")).toMatchObject({
      status: 400,
      body: { error: "invalid_input" },
    });
  });

  it("answers 403 to a visitor", async () => {
    const { h, fileId } = await uploaded();

    expect(await downloadRequest(h.as(h.visitor()), fileId)).toEqual({
      status: 403,
      body: { error: "forbidden" },
    });
  });

  it("answers a member 403 alike for another's file and for no file", async () => {
    const { h, fileId } = await uploaded();
    const other = await h.signIn(await h.seed.member());

    for (const id of [fileId, "01938a00-0000-7000-8000-000000000000"]) {
      expect(await downloadRequest(h.as(other), id)).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
    }
  });

  it("answers 403 instead of throwing when a staff download is refused for 2FA", async () => {
    const w = await formWorld();
    const { h, school } = w;
    const fileId = await uploadScan(w);
    await h.db
      .update(fileAsset)
      .set({ status: "clean" })
      .where(eq(fileAsset.id, fileId));
    await h.seed.grant(
      { id: school.coordinator.userId },
      { role: "staff_admin", scope: { type: "global" } }
    );

    // Staff without a second factor enrolled → 403 enrolment_required, not 500.
    expect(
      await downloadRequest(h.as(school.coordinator.actor), fileId)
    ).toEqual({
      status: 403,
      body: { error: "enrolment_required" },
    });

    // Enrolled but not verified in this session → 403 second_factor_required.
    await h.seed.authenticator({ id: school.coordinator.userId });
    expect(
      await downloadRequest(h.as(school.coordinator.actor), fileId)
    ).toEqual({
      status: 403,
      body: { error: "second_factor_required" },
    });

    // Step-up refusal is also answered 403 instead of propagating.
    const stepUpUseCases: UseCases = {
      ...h.as(school.coordinator.actor),
      getFileDownloadUrl: async () => {
        throw new DomainError("step_up_required", "step up required");
      },
    };
    expect(await downloadRequest(stepUpUseCases, fileId)).toEqual({
      status: 403,
      body: { error: "step_up_required" },
    });

    // Once 2FA is passed in the session, delivery works as before.
    await h.passSecondFactor(school.coordinator.actor);
    expect(
      await downloadRequest(h.as(school.coordinator.actor), fileId)
    ).toEqual({
      status: 302,
      location: expect.any(String),
    });
  });
});

describe("toResponse", () => {
  it("never lets a response be cached or indexed", async () => {
    for (const answer of [
      { status: 302, location: "https://storage.fake.test/b/k?x=1" },
      { status: 403, body: { error: "forbidden" } },
    ]) {
      const response = toResponse(answer);
      expect(response.status).toBe(answer.status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });

  it("keeps the signed URL out of the Referer of the page it opens", () => {
    const response = toResponse({
      status: 302,
      location: "https://storage.fake.test/b/k?x=1",
    });

    expect(response.headers.get("location")).toBe(
      "https://storage.fake.test/b/k?x=1"
    );
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
});

describe("API session refresh through proxy", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refreshes an expired access token with a valid refresh token so presign succeeds, and still denies with no session", async () => {
    vi.stubEnv("APP_ENV", "production");
    const h = await createHarness();
    const member = await h.seed.member();
    const baseIdentity = {
      providerUserId: "user_workos_api_refresh",
      providerSessionId: "session_workos_api_refresh",
      email: member.email,
      externalId: member.id,
    };
    await openLinkedWorkOSSession(h, baseIdentity, member.email, {
      ip: "203.0.113.50",
      userAgent: "Test browser",
    });

    const deps = {
      ...h.deps,
      appEnv: "production" as const,
      identityProvider: {
        ...h.deps.identityProvider!,
        readSession: async (sealed: string) =>
          sealed === "refreshed-sealed-token"
            ? { ...baseIdentity, sealedSession: sealed }
            : null,
        refreshSession: async (sealed: string) =>
          sealed === "expired-sealed-token"
            ? { ...baseIdentity, sealedSession: "refreshed-sealed-token" }
            : null,
      },
    };
    const app = createApp(deps);
    const proxy = createProxy({
      isPublishedCompetitionSlug: async () => false,
      isPublicPostSlug: async () => false,
      refreshSignInSession: (sealed) => refreshWorkosCookie(deps, sealed),
    });

    const expiredCookie = "__Host-foa_workos_session=expired-sealed-token";
    // Without the proxy refresh, the expired access token resolves as visitor -> 403.
    const unrefreshedActor = await resolveActor(
      deps,
      new Headers({ cookie: expiredCookie })
    );
    expect(
      await presignRequest(app.as(unrefreshedActor), {
        ok: true,
        value: pngUpload,
      })
    ).toEqual({ status: 403, body: { error: "forbidden" } });

    // Through the proxy, the expired access token refreshes, forwards the new
    // cookie to the route handler, and sets the refreshed Set-Cookie header.
    const proxied = await proxy(
      new NextRequest("https://foa.example.test/api/files/presign", {
        method: "POST",
        headers: {
          cookie: expiredCookie,
          "content-type": "application/json",
        },
      })
    );
    expect(proxied.cookies.get("__Host-foa_workos_session")?.value).toBe(
      "refreshed-sealed-token"
    );
    const forwardedCookie = proxied.headers.get("x-middleware-request-cookie");
    expect(forwardedCookie).toContain(
      "__Host-foa_workos_session=refreshed-sealed-token"
    );

    const refreshedActor = await resolveActor(
      deps,
      new Headers({ cookie: forwardedCookie ?? "" })
    );
    expect(
      await presignRequest(app.as(refreshedActor), {
        ok: true,
        value: pngUpload,
      })
    ).toMatchObject({ status: 201 });

    // Without a session cookie, the request still has no cookies set and is denied.
    const noSession = await proxy(
      new NextRequest("https://foa.example.test/api/files/presign", {
        method: "POST",
      })
    );
    expect(noSession.headers.get("set-cookie")).toBeNull();
    const visitor = await resolveActor(deps, new Headers());
    expect(
      await presignRequest(app.as(visitor), { ok: true, value: pngUpload })
    ).toEqual({ status: 403, body: { error: "forbidden" } });
  });
});
