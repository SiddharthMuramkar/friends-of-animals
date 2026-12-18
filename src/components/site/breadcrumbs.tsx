import { ChevronRight } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { cn } from "@/lib/utils";

import { SiteLink } from "./site-link";

export type BreadcrumbLink = { href: string; label: string };

/** Parents link to their actual destinations. The current page is marked only
 * when its public record has resolved; during loading the parents still work. */
export async function Breadcrumbs({
  ancestors,
  current,
  label,
  className,
}: {
  ancestors: readonly BreadcrumbLink[];
  current?: BreadcrumbLink;
  label?: string;
  className?: string;
}) {
  const items = current ? [...ancestors, current] : ancestors;
  const t = await getTranslations("common");
  return (
    <nav aria-label={label ?? t("breadcrumb")} className={className}>
      <ol className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {items.map((item, index) => {
          const isCurrent = current !== undefined && index === items.length - 1;
          return (
            <li
              key={item.href}
              className="flex min-w-0 max-w-full items-center gap-2"
            >
              {index > 0 ? (
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-ink-muted"
                />
              ) : null}
              <SiteLink
                href={item.href}
                prefetch={isCurrent ? false : undefined}
                aria-current={isCurrent ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 min-w-0 items-center rounded-sm wrap-anywhere",
                  isCurrent
                    ? "font-semibold text-ink hover:underline active:underline active:opacity-80 forced-colors:underline"
                    : "font-medium text-link underline underline-offset-3 hover:text-link-hover active:text-link-hover active:decoration-3"
                )}
              >
                {item.label}
              </SiteLink>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
