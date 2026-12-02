import "server-only";

import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { env } from "@/env";
import { getWorkspaceAccess } from "./access";
import { adminNavigation, memberNavigation, type NavGroup } from "./navigation";
import { WorkspaceFrame } from "./workspace-frame";

async function translateNavigation(groups: NavGroup[]) {
  const t = await getTranslations("workspace");
  return groups.map(({ title, items }) => ({
    title: t(`groups.${title}`),
    items: items.map((item) => ({ ...item, label: t(`links.${item.label}`) })),
  }));
}

/** Request-time role-aware surfaces. The page and use-case checks still own
 * authorization; this is just the set of destinations visible in navigation. */
export async function MemberWorkspace({ children }: { children: ReactNode }) {
  const user = await getWorkspaceAccess();
  if (!user) {
    // Some routes (judge invitations) accept a visitor. Keep their existing
    // sign-in links and all other pages' own redirect checks intact.
    return (
      <WorkspaceFrame kind="member" authenticated={false}>
        {children}
      </WorkspaceFrame>
    );
  }
  const groups = await translateNavigation(
    memberNavigation(user.access, env().APP_ENV !== "production")
  );
  return (
    <WorkspaceFrame kind="member" groups={groups}>
      {children}
    </WorkspaceFrame>
  );
}

/** StaffGate surrounds this component, including its navigation. */
export async function AdminWorkspace({ children }: { children: ReactNode }) {
  const user = await getWorkspaceAccess();
  if (!user)
    return (
      <WorkspaceFrame kind="staff" authenticated={false}>
        {children}
      </WorkspaceFrame>
    );
  const groups = await translateNavigation(
    adminNavigation(
      user.actor.userId,
      user.access,
      env().APP_ENV !== "production"
    )
  );
  return (
    <WorkspaceFrame kind="staff" groups={groups}>
      {children}
    </WorkspaceFrame>
  );
}
