import { getTranslations } from "next-intl/server";

import { Chip } from "@/components/site/chip";
import { ButtonLink } from "@/components/site/button-link";
import { DASHBOARD_VOLUNTEER } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

import { H, type HeadingLevel } from "./heading";

// The welfare and adoption groups FOA links up. Grid cells on wide
// screens, in reading order around the centre.
const NODES = [
  {
    key: "shelters",
    cell: "md:col-start-1 md:row-start-1",
    tile: "bg-red-600",
  },
  {
    key: "rescuers",
    cell: "md:col-start-3 md:row-start-1",
    tile: "bg-blue-700",
  },
  {
    key: "adopters",
    cell: "md:col-start-1 md:row-start-2",
    tile: "bg-yellow-300",
  },
  {
    key: "volunteers",
    cell: "md:col-start-3 md:row-start-2",
    tile: "bg-pink-400",
  },
  {
    key: "fosters",
    cell: "md:col-start-1 md:row-start-3",
    tile: "bg-teal-400",
  },
  { key: "vets", cell: "md:col-start-3 md:row-start-3", tile: "bg-green-500" },
] as const;

// Centre (50 50) to each outer cell's centre, in a 100×100 box.
const LINES = [
  [17, 17],
  [83, 17],
  [17, 50],
  [83, 50],
  [17, 83],
  [83, 83],
] as const;

/**
 * "We're not a shelter": FOA links people and groups who already care for
 * animals. The directory and adoption listings connect them; volunteering
 * availability is checked in a member's dashboard.
 */
export async function NotAShelter({
  headingLevel = 3,
  className,
}: {
  headingLevel?: HeadingLevel;
  className?: string;
}) {
  const t = await getTranslations("about.shelter");
  return (
    <div className={cn("@container/shelter relative", className)}>
      <div className="relative">
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 hidden size-full text-border-strong md:block"
        >
          {LINES.map(([x, y]) => (
            <line
              key={`${x}-${y}`}
              x1="50"
              y1="50"
              x2={x}
              y2={y}
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="6 6"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <div className="relative grid grid-cols-1 gap-4 max-md:gap-3 max-md:@xs/shelter:grid-cols-2 md:grid-cols-3 md:grid-rows-3 md:gap-x-16 md:gap-y-10">
          <div className="rounded-3xl border-2 border-ink bg-surface p-5 text-center shadow-warm max-md:p-4 max-md:@xs/shelter:col-span-2 md:col-start-2 md:row-start-2 md:self-center">
            <div aria-hidden="true" className="flex justify-center gap-1.5">
              <span className="size-4 rounded-[22%] bg-red-600" />
              <span className="size-4 rounded-[22%] bg-green-500" />
              <span className="size-4 rounded-[22%] bg-blue-700" />
            </div>
            <H
              level={headingLevel}
              className="mt-3 font-display text-h4 text-ink max-md:mt-2"
            >
              {t("centre")}
            </H>
            <p className="mt-1 text-sm text-ink-muted">{t("centreNote")}</p>
          </div>
          <ul className="contents">
            {NODES.map(({ key, cell, tile }) => (
              <li
                key={key}
                className={cn(
                  "flex items-start gap-3 rounded-3xl border-2 border-dashed border-border-strong bg-surface p-4 max-md:gap-2 max-md:rounded-2xl max-md:p-3",
                  cell
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-1 size-5 shrink-0 rounded-[22%] max-md:mt-0.5 max-md:size-4",
                    tile
                  )}
                />
                <span className="flex min-w-0 flex-col items-start gap-1.5 max-md:gap-1">
                  <span className="max-w-full font-semibold text-ink max-md:text-sm max-md:leading-snug">
                    {t(`nodes.${key}`)}
                  </span>
                  <Chip
                    tone="neutral"
                    className="max-md:min-h-6 max-md:px-2 max-md:py-0.5 max-md:text-xs"
                  >
                    {t(
                      key === "adopters"
                        ? "adoption"
                        : key === "volunteers"
                          ? "volunteer"
                          : "directory"
                    )}
                  </Chip>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="relative mt-8 flex flex-wrap justify-center gap-3 max-sm:mt-5 max-sm:gap-2">
        <ButtonLink href={ROUTES.ngos.path} variant="secondary">
          {t("directoryLink")}
        </ButtonLink>
        <ButtonLink href={ROUTES.adopt.path} variant="secondary">
          {t("adoptionLink")}
        </ButtonLink>
        <ButtonLink href={DASHBOARD_VOLUNTEER} variant="quiet">
          {t("volunteerLink")}
        </ButtonLink>
      </div>
    </div>
  );
}
