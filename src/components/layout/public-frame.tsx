import type { ReactNode } from "react";

import { HelperSlot } from "@/components/helper/helper-slot";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

import { PageMain } from "./page-main";

/** Public marketing and support pages retain a full header and footer.
 * The root's Quick exit slot is visually between them on safeguarding.
 */
export function PublicFrame({
  children,
  anonymous = false,
}: {
  children: ReactNode;
  anonymous?: boolean;
}) {
  return (
    <>
      <SiteHeader anonymous={anonymous} />
      <div data-public-shell className="order-2 flex min-w-0 flex-1 flex-col">
        <PageMain>{children}</PageMain>
        <SiteFooter />
      </div>
      {anonymous ? null : <HelperSlot />}
    </>
  );
}
