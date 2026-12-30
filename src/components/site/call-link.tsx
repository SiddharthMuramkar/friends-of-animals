import type { ReactNode } from "react";

import { contactHref } from "@/lib/contact";

import { CONTACT_LINK } from "./contact-fact";

/** A short emergency number inside a sentence, e.g. "call 112". */
export function CallLink({
  number,
  children,
}: {
  number: string;
  children: ReactNode;
}) {
  return (
    <a
      href={contactHref("phone", number)}
      className={`${CONTACT_LINK} inline-block font-bold`}
    >
      {children}
    </a>
  );
}
