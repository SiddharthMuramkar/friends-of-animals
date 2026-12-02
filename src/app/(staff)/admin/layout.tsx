import { connection } from "next/server";
import { Suspense } from "react";

import { AdminWorkspace } from "@/components/workspace/workspace";
import { FactsReadiness } from "./_components/facts-readiness";

// Keep the nonce CSP and StaffGate outside every Suspense boundary.
export const instant = false;

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await connection();
  return (
    <AdminWorkspace>
      <Suspense fallback={null}>
        <FactsReadiness />
      </Suspense>
      {children}
    </AdminWorkspace>
  );
}
