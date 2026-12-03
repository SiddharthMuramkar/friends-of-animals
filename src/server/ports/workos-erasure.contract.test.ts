import { expect, it } from "vitest";

import { workosIdentityMaintenance } from "./identity-provider-workos";

const providerId = "user_0123456789abcdefghijklmnop";
const owner = "00000000-0000-4000-8000-000000000001";

function stub(externalId: string | null, { missing = false } = {}) {
  const requests: string[] = [];
  let gone = missing;
  const fetchFn: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    requests.push(request.method + " " + new URL(request.url).pathname);
    if (gone) return Response.json({ message: "not found" }, { status: 404 });
    if (request.method === "DELETE") {
      gone = true;
      return new Response(null, { status: 204 });
    }
    return Response.json({
      object: "user",
      id: providerId,
      email: "synthetic@example.test",
      email_verified: true,
      external_id: externalId,
    });
  };
  return {
    requests,
    maintenance: workosIdentityMaintenance("synthetic-key", fetchFn),
  };
}

it("deletes the exact approved identity and treats a later missing identity as success", async () => {
  const { requests, maintenance } = stub(owner);
  await maintenance.deleteIdentity(providerId, owner);
  await maintenance.deleteIdentity(providerId, owner);
  expect(requests).toEqual([
    `GET /user_management/users/${providerId}`,
    `DELETE /user_management/users/${providerId}`,
    `GET /user_management/users/${providerId}`,
  ]);
});

it("refuses an identity relinked outside the approved account without a DELETE", async () => {
  const { requests, maintenance } = stub(
    "00000000-0000-4000-8000-000000000002"
  );
  await expect(maintenance.deleteIdentity(providerId, owner)).rejects.toThrow(
    "The identity provider is unavailable"
  );
  expect(requests).toEqual([`GET /user_management/users/${providerId}`]);
});
