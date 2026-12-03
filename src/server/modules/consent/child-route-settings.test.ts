import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { auditLog } from "@/server/db/schema";
import { createHarness } from "@/test/harness";

import { childRouteActive } from "./child-route-settings";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "./domain/child-route-settings";
import { publishNextVersion } from "./testing";

describe("child route approvals", () => {
  it("requires separate issue evidence and published documents for each production route", async () => {
    const h = await createHarness({ appEnv: "production" });
    const actor = await h.signIn(await h.seed.superAdmin());
    const owner = h.as(actor);
    const individual = (signOffIssue?: number) =>
      owner.changeSetting({
        key: INDIVIDUAL_CHILD_ROUTE,
        value: true,
        signOffIssue,
      });
    const school = (signOffIssue: number) =>
      owner.changeSetting({
        key: SCHOOL_CHILD_ROUTE,
        value: true,
        signOffIssue,
      });

    expect(
      await childRouteActive(h.db, "production", INDIVIDUAL_CHILD_ROUTE)
    ).toBe(false);
    expect(await childRouteActive(h.db, "production", SCHOOL_CHILD_ROUTE)).toBe(
      false
    );
    expect(await individual()).toEqual({
      ok: false,
      error: "not_ready",
      reason: "child_route_sign_off_required",
    });
    await publishNextVersion(h, "participation");
    expect(await individual(501)).toEqual({
      ok: false,
      error: "not_ready",
      reason: "child_route_documents_unpublished",
    });
    await publishNextVersion(h, "public_display");
    expect(await individual(501)).toEqual({ ok: true, changed: true });
    expect(
      await childRouteActive(h.db, "production", INDIVIDUAL_CHILD_ROUTE)
    ).toBe(true);
    expect(await childRouteActive(h.db, "production", SCHOOL_CHILD_ROUTE)).toBe(
      false
    );
    expect(await school(502)).toEqual({
      ok: false,
      error: "not_ready",
      reason: "child_route_documents_unpublished",
    });
    await publishNextVersion(h, "school_participation_declaration");
    expect(await school(502)).toEqual({ ok: true, changed: true });
    expect(await childRouteActive(h.db, "production", SCHOOL_CHILD_ROUTE)).toBe(
      true
    );

    const [proof] = await h.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.entityId, SCHOOL_CHILD_ROUTE));
    expect(proof?.after).toEqual({ value: true, signOffIssue: 502 });
    expect(
      await owner.changeSetting({ key: SCHOOL_CHILD_ROUTE, value: false })
    ).toEqual({ ok: true, changed: true });
    expect(await childRouteActive(h.db, "production", SCHOOL_CHILD_ROUTE)).toBe(
      false
    );
    expect(
      await childRouteActive(h.db, "production", INDIVIDUAL_CHILD_ROUTE)
    ).toBe(true);
  });

  it("refuses ordinary accounts and a super admin without fresh step-up", async () => {
    const h = await createHarness();
    const member = h.as(await h.signIn(await h.seed.member()));
    const admin = h.as(await h.signIn(await h.seed.superAdmin()));
    const setting = { key: INDIVIDUAL_CHILD_ROUTE, value: false };
    await expect(member.changeSetting(setting)).rejects.toMatchObject({
      code: "forbidden",
    });
    h.clock.advance({ minutes: 11 });
    await expect(admin.changeSetting(setting)).rejects.toMatchObject({
      code: "step_up_required",
    });
    expect(await childRouteActive(h.db, "local", INDIVIDUAL_CHILD_ROUTE)).toBe(
      true
    );
  });
});
