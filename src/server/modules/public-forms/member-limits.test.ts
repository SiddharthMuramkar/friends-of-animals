import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import { formRateLimit } from "@/server/db/schema";
import { validListing } from "@/server/modules/directory/testing";
import { createHarness, type Harness } from "@/test/harness";

import { MEMBER_WRITES_PER_HOUR, memberWriteLimit } from "./member-limits";

const LIMITED = { ok: false, error: "rate_limited" };

function upload(h: Harness, actor: Actor) {
  return h.as(actor).requestUpload({
    purpose: "test_upload",
    contentType: "image/png",
    sizeBytes: 1000,
  });
}

/** Uses up all but `left` of the person's hour of `write`. */
async function useUp(
  h: Harness,
  actor: Actor,
  write: keyof typeof MEMBER_WRITES_PER_HOUR,
  left = 0
) {
  const ctx = { ...h.deps, actor };
  for (let n = MEMBER_WRITES_PER_HOUR[write]; n > left; n -= 1)
    expect(await memberWriteLimit(ctx, write)).toBeNull();
}

describe("hourly limits on what a signed-in person writes", () => {
  it("refuses the write past the limit, and takes it again an hour later", async () => {
    const h = await createHarness();
    const owner = await h.signIn(await h.seed.member());
    await useUp(h, owner, "directory.register");

    expect(await h.as(owner).registerListing(validListing())).toEqual(LIMITED);
    expect(await h.as(owner).listMyListings()).toEqual([]);

    h.clock.advance({ hours: 1 });
    expect(await h.as(owner).registerListing(validListing())).toMatchObject({
      ok: true,
    });
  });

  it("counts each person and each kind of write on its own", async () => {
    const h = await createHarness();
    const busy = await h.signIn(await h.seed.member());
    const colleague = await h.signIn(await h.seed.member());
    await useUp(h, busy, "directory.register");

    expect(await upload(h, busy)).toMatchObject({ ok: true });
    expect(await h.as(colleague).registerListing(validListing())).toMatchObject(
      { ok: true }
    );
  });

  it("doesn't count a form with mistakes in it", async () => {
    const h = await createHarness();
    const owner = await h.signIn(await h.seed.member());
    await useUp(h, owner, "directory.register", 1);

    for (let n = 0; n < 3; n += 1)
      expect(
        await h.as(owner).registerListing(validListing({ name: "" }))
      ).toMatchObject({ ok: false, error: "invalid_input" });
    expect(await h.as(owner).registerListing(validListing())).toMatchObject({
      ok: true,
    });
  });

  it("lets a teacher add 200 pupils' files, several each, in one sitting", async () => {
    const h = await createHarness();
    const teacher = await h.signIn(await h.seed.member());
    const alreadySent = (count: number) =>
      h.db
        .update(formRateLimit)
        .set({ count })
        .where(eq(formRateLimit.form, "file.upload"));
    expect(await upload(h, teacher)).toMatchObject({ ok: true });

    await alreadySent(200 * 5);
    expect(await upload(h, teacher)).toMatchObject({ ok: true });

    await alreadySent(MEMBER_WRITES_PER_HOUR["file.upload"]);
    expect(await upload(h, teacher)).toEqual(LIMITED);
  });

  it("leaves work no person asked for unlimited", async () => {
    const h = await createHarness();
    const ctx = {
      ...h.deps,
      actor: { kind: "system", process: "worker" } as const,
    };
    for (let n = 0; n <= MEMBER_WRITES_PER_HOUR["volunteer.apply"]; n += 1)
      expect(await memberWriteLimit(ctx, "volunteer.apply")).toBeNull();
  });
});
