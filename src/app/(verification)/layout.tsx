import type { ReactNode } from "react";

import { PublicFrame } from "@/components/layout/public-frame";

/** The routine availability probe must not look up sessions even if
 * somebody visits it with cookies. The real certificate lookup retains
 * its existing database-backed route and account navigation. */
export default function VerificationLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <PublicFrame anonymous>{children}</PublicFrame>;
}
