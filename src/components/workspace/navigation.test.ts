import { describe, expect, it } from "vitest";

import type { MyAccess } from "@/server/access";
import { dashboardsFor } from "@/server/access/domain/dashboards";
import type { Grant, Role } from "@/server/access/domain/roles";

import { adminNavigation, memberNavigation } from "./navigation";

const global = (...roles: Role[]): Grant[] =>
  roles.map((role) => ({ role, scope: { type: "global" } }));
function access(grants: Grant[]): MyAccess {
  return { grants, dashboards: dashboardsFor(grants) };
}
function adminLinks(grants: Grant[], nonProduction = false) {
  return adminNavigation("user", access(grants), nonProduction).flatMap((g) =>
    g.items.map((item) => item.href)
  );
}
function memberLinks(grants: Grant[], nonProduction = false) {
  return memberNavigation(access(grants), nonProduction).flatMap((g) =>
    g.items.map((item) => item.href)
  );
}

it("offers every member their activities and account but not other role workspaces", () => {
  const links = memberLinks([]);
  expect(links).toEqual(
    expect.arrayContaining([
      "/dashboard",
      "/participant",
      "/guardian",
      "/dashboard/certificates",
      "/dashboard/volunteer",
      "/organisation",
      "/account/security",
      "/account/notifications",
      "/account/sessions",
    ])
  );
  expect(links).not.toContain("/admin");
  expect(links).not.toContain("/judge");
  expect(links).not.toContain("/institution/competitions");
  expect(links).not.toContain("/account/files");
  expect(memberLinks([], true)).toContain("/account/files");
});

it("shows granted workspaces, including institution coordinators without an institution admin grant", () => {
  const links = memberLinks([
    ...global("judge", "finance"),
    {
      role: "institution_coordinator",
      scope: { type: "institution", id: "school" },
    },
  ]);
  expect(links).toEqual(
    expect.arrayContaining([
      "/admin",
      "/judge",
      "/institution/competitions",
      "/institution/artwork",
    ])
  );
  expect(links.slice(0, 2)).toEqual(["/dashboard", "/admin"]);
  expect(links).not.toContain("/institution/coordinators");
  expect(
    memberLinks([
      {
        role: "institution_admin",
        scope: { type: "institution", id: "school" },
      },
    ])
  ).toContain("/institution");
});

describe("staff navigation mirrors list policy", () => {
  it("does not advertise a staff route to an ordinary member", () => {
    expect(adminLinks([])).toEqual(["/dashboard", "/account/sessions"]);
  });
  it("keeps finance tools and report access together", () => {
    const links = adminLinks(global("finance"));
    expect(links).toEqual(
      expect.arrayContaining([
        "/admin",
        "/admin/ledger",
        "/admin/donations",
        "/admin/payments/review",
        "/admin/refunds",
        "/admin/inbox",
        "/admin/reports",
      ])
    );
    expect(links.slice(0, 2)).toEqual(["/admin", "/dashboard"]);
    expect(links).not.toContain("/admin/auctions");
    expect(links).not.toContain("/admin/roles");
    expect(links).not.toContain("/admin/safeguarding");
  });
  it("does not treat super admin as a wildcard or expose preview-only forms in production", () => {
    const links = adminLinks(global("super_admin"));
    expect(links).toEqual(
      expect.arrayContaining([
        "/admin/roles",
        "/admin/settings",
        "/admin/audit",
        "/admin/consent-documents",
        "/admin/competitions",
        "/admin/directory",
        "/admin/gallery",
        // #370: a super admin publishes the privacy notice and terms, and
        // records legal reviews, there; saving drafts stays the content
        // manager's.
        "/admin/cms",
      ])
    );
    for (const forbidden of [
      "/admin/ledger",
      "/admin/safeguarding",
      "/admin/privacy/requests",
      "/admin/auctions",
      "/admin/consent-forms",
    ])
      expect(links).not.toContain(forbidden);
    expect(adminLinks(global("super_admin"), true)).toContain(
      "/admin/consent-forms"
    );
  });
  it("includes scoped competition and adoption queues without implying global permission", () => {
    const links = adminLinks([
      {
        role: "competition_manager",
        scope: { type: "competition", id: "comp" },
      },
      {
        role: "adoption_coordinator",
        scope: { type: "organisation", id: "org" },
      },
    ]);
    expect(links).toEqual(
      expect.arrayContaining([
        "/admin",
        "/admin/competitions",
        "/admin/judging/rounds",
        "/admin/certificates",
        "/admin/artwork",
        "/admin/reports",
        "/admin/surveys",
        "/admin/adoptions",
      ])
    );
    expect(links).not.toContain("/admin/refunds");
    expect(links).not.toContain("/admin/inbox");
  });
  it("preserves exclusive safeguarding and privacy roles", () => {
    expect(adminLinks(global("safeguarding_lead"))).toContain(
      "/admin/safeguarding"
    );
    expect(adminLinks(global("safeguarding_lead"))).not.toContain(
      "/admin/privacy/requests"
    );
    expect(adminLinks(global("grievance_officer"))).toContain(
      "/admin/privacy/requests"
    );
    expect(adminLinks(global("grievance_officer"))).not.toContain(
      "/admin/safeguarding"
    );
  });
  it("combines grants without duplicated links or empty groups", () => {
    const groups = adminNavigation(
      "user",
      access(
        global("finance", "content_manager", "community_manager", "staff_admin")
      ),
      true
    );
    const hrefs = groups.flatMap((group) =>
      group.items.map((item) => item.href)
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(groups.every((group) => group.items.length > 0)).toBe(true);
  });
});
