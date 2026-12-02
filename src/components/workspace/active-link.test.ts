import { describe, expect, it } from "vitest";
import { activeLink, type WorkspaceGroup } from "./active-link";

const groups: WorkspaceGroup[] = [
  {
    title: "Admin",
    items: [
      { href: "/admin", label: "Home", exact: true },
      { href: "/admin/privacy", label: "Data inventory" },
      { href: "/admin/privacy/requests", label: "Privacy requests" },
      {
        href: "/institution/competitions",
        label: "Institution competitions",
        activePaths: ["/institution/registrations"],
      },
      { href: "/dashboard", label: "Dashboard", exact: true },
    ],
  },
];

describe("activeLink", () => {
  it("selects the most specific destination", () => {
    expect(activeLink(groups, "/admin/privacy/requests/12")).toBe(
      "/admin/privacy/requests"
    );
    expect(activeLink(groups, "/admin/privacy")).toBe("/admin/privacy");
  });
  it("marks root links only on their own page", () => {
    expect(activeLink(groups, "/admin")).toBe("/admin");
    expect(activeLink(groups, "/admin/missing")).toBeUndefined();
    expect(activeLink(groups, "/dashboard/donations")).toBeUndefined();
  });
  it("marks the owning feature for related nested paths", () => {
    expect(activeLink(groups, "/institution/registrations/r1/pay")).toBe(
      "/institution/competitions"
    );
    expect(activeLink(groups, "/institution/registration")).toBeUndefined();
  });
  it("does not pretend a path is known during a suspense fallback", () =>
    expect(activeLink(groups, null)).toBeUndefined());
});
