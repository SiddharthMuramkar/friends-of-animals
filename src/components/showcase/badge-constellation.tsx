import {
  Award,
  HandHeart,
  Megaphone,
  Palette,
  Plus,
  School,
  Users,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ComponentType, SVGProps } from "react";

import { Chip } from "@/components/site/chip";
import { cn } from "@/lib/utils";

import { H, type HeadingLevel, sub } from "./heading";

/** EngagementMilestone values, in enum order. */
const BADGES = [
  "participant",
  "schoolWinner",
  "finalist",
  "communityMember",
  "volunteer",
  "ambassador",
] as const;
type Badge = (typeof BADGES)[number];

// Modules that open later: their badges can't be earned yet.
const LATER: ReadonlySet<Badge> = new Set([
  "communityMember",
  "volunteer",
  "ambassador",
]);

const LOOK: Record<
  Badge,
  { tile: string; Icon: ComponentType<SVGProps<SVGSVGElement>>; tilt: string }
> = {
  participant: {
    tile: "bg-blue-700 text-white",
    Icon: Palette,
    tilt: "-rotate-3",
  },
  schoolWinner: {
    tile: "bg-green-700 text-white",
    Icon: School,
    tilt: "rotate-2",
  },
  finalist: { tile: "bg-red-600 text-white", Icon: Award, tilt: "-rotate-2" },
  communityMember: {
    tile: "bg-teal-400 text-neutral-900",
    Icon: Users,
    tilt: "rotate-3",
  },
  volunteer: {
    tile: "bg-pink-400 text-neutral-900",
    Icon: HandHeart,
    tilt: "-rotate-1",
  },
  ambassador: {
    tile: "bg-yellow-300 text-neutral-900",
    Icon: Megaphone,
    tilt: "rotate-2",
  },
};

/**
 * "Badges, not a ladder": the six milestones as independent tile-badges,
 * each with how it is earned. No streaks, points, expiry or rankings.
 * Native <details>, no JS.
 */
export async function BadgeConstellation({
  headingLevel = 2,
  id = "badges",
  intro = true,
  className,
}: {
  headingLevel?: HeadingLevel;
  /** id for the heading (for aria-labelledby). */
  id?: string;
  intro?: boolean;
  className?: string;
}) {
  const t = await getTranslations("about.badges");
  return (
    <div className={className}>
      {intro ? (
        <div className="max-w-3xl">
          <H
            level={headingLevel}
            id={id}
            className="text-(--section-heading,var(--ink))"
          >
            {t("title")}
          </H>
          <p className="mt-2.5 max-w-prose text-base text-ink-muted sm:mt-4 sm:text-lead">
            {t("lead")}
          </p>
        </div>
      ) : null}
      <ul
        className={cn(
          "grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-5",
          intro && "mt-5 sm:mt-10"
        )}
      >
        {BADGES.map((badge, i) => {
          const { tile, Icon, tilt } = LOOK[badge];
          return (
            <li
              key={badge}
              className={cn("min-w-0", i % 2 === 1 && "sm:mt-10")}
            >
              <details className="group rounded-3xl border-2 border-border bg-surface shadow-warm transition-[border-color,translate,scale] open:border-border-strong has-[>summary:active]:border-border-strong motion-safe:hover:-translate-y-0.5 motion-safe:has-[>summary:active]:scale-[0.98]">
                <summary className="flex min-h-11 cursor-pointer list-none flex-col items-center gap-1.5 rounded-3xl p-3 text-center select-none transition-colors duration-150 active:bg-surface-muted dark:active:bg-surface-raised sm:gap-3 sm:p-5 [&::-webkit-details-marker]:hidden">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid size-12 place-items-center rounded-[22%] shadow-warm transition-transform sm:size-20 motion-safe:group-hover:rotate-0",
                      tile,
                      tilt
                    )}
                  >
                    <Icon className="size-6 sm:size-9" strokeWidth={2.25} />
                  </span>
                  <H
                    level={sub(headingLevel)}
                    className="max-w-full font-display text-base leading-tight font-bold wrap-anywhere text-ink sm:text-h5"
                  >
                    {t(`items.${badge}.name`)}
                  </H>
                  {LATER.has(badge) ? (
                    <Chip tone="neutral">{t("later")}</Chip>
                  ) : null}
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-link sm:text-sm">
                    <Plus
                      aria-hidden="true"
                      className="size-4 transition-transform group-open:rotate-45"
                    />
                    {t("howEarned")}
                  </span>
                </summary>
                <p className="px-3 pb-3.5 text-center text-sm text-ink-muted sm:px-5 sm:pb-5 sm:text-body">
                  {t(`items.${badge}.earn`)}
                </p>
              </details>
            </li>
          );
        })}
      </ul>
      <p className="mt-5 max-w-prose rounded-2xl bg-surface p-3.5 text-sm text-ink sm:mt-14 sm:p-4 sm:text-body">
        {t("note")}
      </p>
    </div>
  );
}
