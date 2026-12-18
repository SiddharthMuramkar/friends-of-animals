import { getTranslations } from "next-intl/server";

import { Illustration } from "@/components/art/illustration";
import { KolamDivider } from "@/components/art/kolam-divider";
import type { SiteArtId } from "@/lib/art";
import { cn } from "@/lib/utils";

/** The three links, in order, each with its drawing. */
const STEPS = [
  { key: "create", art: "chain-create" },
  { key: "wall", art: "chain-wall" },
  { key: "street", art: "chain-street" },
] as const satisfies readonly { key: string; art: SiteArtId }[];

// How wide each drawing renders, by the Section width around the chain: a
// column of three from md (gap-x-20 between), three compact columns on wide
// enough phones, and 144px (w-36) beside its caption on narrow viewports.
const SIZES = {
  wide: "(min-width: 1024px) 320px, (min-width: 768px) 25vw, (min-width: 640px) 30vw, 144px",
  prose: "(min-width: 768px) 187px, (min-width: 640px) 30vw, 144px",
} as const;

/**
 * From a child's drawing to a kinder street, in three illustrations: a
 * sketchbook by the window, pictures pinned up at school, a kinder street
 * corner, each with a hand-lettered caption. From md they stand in a row,
 * a kolam line joining each to the next; on standard phones they sit three
 * across so the chain stays compact, and on narrow screens or enlarged text
 * each sits small beside its caption with a short kolam below. Each drawing
 * keeps its alt text. Shown on /about and /donate.
 */
export async function KindnessChain({
  container = "wide",
  className,
}: {
  /** The width of the Section around it, for the images' `sizes`. */
  container?: keyof typeof SIZES;
  className?: string;
}) {
  const t = await getTranslations("about.how.chain");
  return (
    <div className={cn("@container/chain", className)}>
      <ol
        // oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the list role once list-style is none (WebKit bug 170179), and the steps' order matters
        role="list"
        className="grid grid-cols-1 max-md:@xs/chain:grid-cols-3 max-md:@xs/chain:items-start max-md:@xs/chain:gap-x-3 md:grid-cols-3 md:items-start md:gap-x-20"
      >
        {STEPS.map(({ key, art }, i) => {
          const joined = i < STEPS.length - 1;
          return (
            <li key={key} className="@container">
              {/* Below md, from @xs/chain the three drawings sit in one compact
                  row. Narrower or under enlarged text they stack, and the
                  caption wraps under its drawing below 17rem. */}
              <figure className="flex flex-wrap items-center gap-4 max-md:@xs/chain:block md:block">
                <div className="relative w-36 max-w-full shrink-0 max-md:@xs/chain:w-auto md:w-auto">
                  <Illustration
                    id={art}
                    sizes={SIZES[container]}
                    pop
                    className="mx-auto w-full max-w-xs"
                  />
                  {joined ? (
                    <KolamDivider
                      dots={2}
                      className="absolute top-1/2 left-full hidden w-20 -translate-y-1/2 md:flex"
                    />
                  ) : null}
                </div>
                <figcaption className="min-w-0 flex-1 basis-28 text-start font-hand text-lead leading-snug text-balance text-ink max-md:@xs/chain:mt-2 max-md:@xs/chain:text-center max-md:@xs/chain:text-base md:mt-4 md:text-center">
                  {t(key)}
                </figcaption>
              </figure>
              {/* Down the drawings' left side between steps when stacked. Not
                  once the caption wraps under the drawing: it would cross the
                  caption. */}
              {joined ? (
                <div className="relative h-8 max-md:@xs/chain:hidden md:hidden">
                  <KolamDivider
                    dots={2}
                    className="absolute top-px left-5.5 w-16 -translate-1/2 rotate-90 @max-[17rem]:hidden"
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
