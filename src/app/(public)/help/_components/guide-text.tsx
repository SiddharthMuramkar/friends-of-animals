import { Fragment, type ReactNode } from "react";

import { textLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { messages } from "@/i18n/messages";
import { type RouteId, ROUTES } from "@/lib/routes";

const PAGE_LINK = /^nav\.links\.(\w+)$/;

/** The live copy at a key; guide.test.ts checks that every key has one. */
function label(key: string): string {
  return String(
    key
      .split(".")
      .reduce<unknown>(
        (at, part) => (at as Record<string, unknown> | undefined)?.[part],
        messages
      )
  );
}

/**
 * A line of the guide with its [[message.key]]s as the site's own words: a
 * public page's name is a link to it, and a button's is bold.
 */
export function GuideText({ children }: { children: string }): ReactNode {
  return children.split(/\[\[|\]\]/).map((part, i) => {
    // Odd parts are the keys.
    if (i % 2 === 0) return part;
    const id = PAGE_LINK.exec(part)?.[1];
    return (
      <Fragment key={i}>
        {id && Object.hasOwn(ROUTES, id) ? (
          <SiteLink href={ROUTES[id as RouteId].path} className={textLink}>
            {label(part)}
          </SiteLink>
        ) : (
          <strong>{label(part)}</strong>
        )}
      </Fragment>
    );
  });
}
