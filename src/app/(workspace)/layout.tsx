import { connection } from "next/server";
import type { ReactNode } from "react";

import { MemberWorkspace } from "@/components/workspace/workspace";

// Signed-in routes carry a per-request CSP nonce. No prerendered shell.
export const instant = false;

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  await connection();
  return <MemberWorkspace>{children}</MemberWorkspace>;
}
