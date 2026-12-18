import { describe, expect, it } from "vitest";

import {
  adoptionWorld,
  applied,
  coordinator,
} from "@/server/modules/adoption/applications/testing";
import { createHarness } from "@/test/harness";

import { loadAdminAdoptionApplication } from "./load-application";

const MISSING_UUID = "00000000-0000-4000-8000-000000000000";

describe("loadAdminAdoptionApplication", () => {
  it("calls notFound() for a syntactically invalid application id", async () => {
    const h = await createHarness();
    const coord = await coordinator(h);
    const member = await h.signIn(await h.seed.member());

    for (const actor of [coord, member]) {
      await expect(
        loadAdminAdoptionApplication(h, actor, "smoke-probe")
      ).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    }
  });

  it("returns null for both missing and unauthorized UUIDs so ids cannot be probed", async () => {
    const h = await createHarness();
    const world = await adoptionWorld(h);
    const id = await applied(h, world);
    const coord = await coordinator(h);
    const member = await h.signIn(await h.seed.member());

    expect(
      await loadAdminAdoptionApplication(h, coord, MISSING_UUID)
    ).toBeNull();
    expect(await loadAdminAdoptionApplication(h, member, id)).toBeNull();
    expect(
      await loadAdminAdoptionApplication(h, member, MISSING_UUID)
    ).toBeNull();
  });

  it("returns the application for an authorized coordinator", async () => {
    const h = await createHarness();
    const world = await adoptionWorld(h);
    const id = await applied(h, world);
    const coord = await coordinator(h);

    await expect(
      loadAdminAdoptionApplication(h, coord, id)
    ).resolves.toMatchObject({
      id,
      status: "submitted",
      animal: { name: "Bruno" },
    });
  });

  it("redirects a coordinator who hasn't passed their second factor", async () => {
    const h = await createHarness();
    const world = await adoptionWorld(h);
    const id = await applied(h, world);
    const account = await h.seed.member();
    await h.seed.grant(account, {
      role: "adoption_coordinator",
      scope: { type: "global" },
    });
    await h.seed.authenticator(account);
    const halfSignedIn = await h.signIn(account, undefined, {
      secondFactor: false,
    });

    await expect(
      loadAdminAdoptionApplication(h, halfSignedIn, id)
    ).rejects.toMatchObject({
      message: "NEXT_REDIRECT",
      digest: expect.stringContaining(
        `/auth/second-factor?next=${encodeURIComponent(`/admin/adoptions/${id}`)}`
      ),
    });
  });
});
