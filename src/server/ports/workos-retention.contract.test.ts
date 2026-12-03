import { expect, it } from "vitest";

import { workosIdentityDirectory } from "./identity-provider-workos";

const id = "user_0123456789abcdefghijklmnop";
const createdAt = "2026-12-01T00:00:00.000Z";
const fixture = {
  object: "user",
  id,
  email: "synthetic@example.test",
  email_verified: true,
  external_id: null,
  created_at: createdAt,
  updated_at: createdAt,
  last_sign_in_at: null,
};

it("projects the paged WorkOS directory and grants deletion solely with exclusive configuration", async () => {
  const requests: { method: string; path: string; params: URLSearchParams }[] =
    [];
  let gone = false;
  const fetchFn: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    const url = new URL(request.url);
    requests.push({
      method: request.method,
      path: url.pathname,
      params: url.searchParams,
    });
    if (gone) return Response.json({ message: "not found" }, { status: 404 });
    if (request.method === "DELETE") {
      gone = true;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/user_management/users") {
      return Response.json({
        object: "list",
        data: [fixture],
        list_metadata: { before: null, after: "next" },
      });
    }
    return Response.json(fixture);
  };
  const readOnly = workosIdentityDirectory("synthetic-key", false, fetchFn);
  expect(readOnly.removeUnused).toBeUndefined();
  const projection = {
    providerUserId: id,
    email: fixture.email,
    createdAt: new Date(createdAt),
    lastSignInAt: null,
    hasExternalId: false,
  };
  expect(await readOnly.list({ after: "first", limit: 4 })).toEqual({
    identities: [projection],
    nextCursor: "next",
  });
  expect(requests[0]?.params.get("limit")).toBe("4");
  expect(requests[0]?.params.get("after")).toBe("first");
  expect(await readOnly.inspect(id)).toEqual(projection);
  const exclusive = workosIdentityDirectory("synthetic-key", true, fetchFn);
  if (!exclusive.removeUnused)
    throw new Error("Missing exclusive deletion capability");
  await exclusive.removeUnused(id);
  await exclusive.removeUnused(id);
  expect(await readOnly.inspect(id)).toBeNull();
  expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "GET /user_management/users",
    `GET /user_management/users/${id}`,
    `DELETE /user_management/users/${id}`,
    `DELETE /user_management/users/${id}`,
    `GET /user_management/users/${id}`,
  ]);
});
