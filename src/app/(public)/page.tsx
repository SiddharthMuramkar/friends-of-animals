import {
  ArrowRight,
  CalendarDays,
  Heart,
  Megaphone,
  Palette,
  PawPrint,
  School,
  Trophy,
} from "lucide-react";
import type { Metadata } from "next";
import { SiteLink } from "@/components/site/site-link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { EventInfo, type PublicEvent } from "@/components/events/event-info";
import { CardPeek } from "@/components/art/card-peek";
import { Illustration } from "@/components/art/illustration";
import { LivingBurst } from "@/components/art/living-burst";
import { LivingIllustration } from "@/components/art/living-illustration";
import { type Sticker, StickerScatter } from "@/components/art/sticker-scatter";
import { BadgeConstellation } from "@/components/showcase/badge-constellation";
import { CertificatePreview } from "@/components/showcase/certificate-preview";
import { cachedNow } from "@/components/showcase/clock";
import type { CompetitionView } from "@/components/competitions/model";
import { CompetitionCard } from "@/components/showcase/competition-card";
import { ArtworkCards } from "./gallery/_artwork";
import { as } from "@/server/app";
import { PUBLIC_READER } from "./competitions/_lib/public-reader";
import { HappyMosaic } from "@/components/showcase/happy-mosaic";
import { ImpactCounters } from "@/components/showcase/impact-counters";
import { JudgingPath } from "@/components/showcase/judging-path";
import { QuoteFigure } from "@/components/showcase/quote-figure";
import { SeasonalCard } from "@/components/showcase/seasonal-card";
import { StoryCard } from "@/components/showcase/story-card";
import { TwoDoors } from "@/components/showcase/two-doors";
import { ButtonLink } from "@/components/site/button-link";
import { Eyebrow, SectionHeading } from "@/components/site/heading";
import { ExplainState } from "@/components/site/explain-state";
import { Photo } from "@/components/site/photo";
import { Section } from "@/components/site/section";
import { type TileHue, TileMarker } from "@/components/site/tile";
import { siteArtIfMade } from "@/lib/art";
import type { SiteImageId } from "@/lib/images";
import { ROUTES, slugHref } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { isSampleContentEnabled } from "@/lib/site";
import { cn } from "@/lib/utils";
import { CmsDraftPreview } from "@/app/_components/cms-draft-preview";
import { inlineLink } from "@/components/site/link-styles";
import { Live } from "@/components/site/live";
import {
  type HomePage,
  loadHomePage,
  loadPublishedHomePage,
  seedHomePage,
} from "@/server/modules/cms/site-pages";
import { loadLatestPublishedPosts } from "@/server/modules/cms/posts/loaders";
import {
  liveHomeCompetitions,
  publishedHomeCompetitions,
} from "./competitions/_lib/public-reads";
import {
  liveHomeEvents,
  publishedHomeEvents,
} from "./events/_lib/public-reads";

import {
  activeAnnouncement,
  homeCompetitions,
  type HomeLayout,
  type HomeSectionKey,
  openAnnouncement,
  visibleSections,
} from "../_components/home-layout";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("home.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.home.path,
    absoluteTitle: true,
  });
}

// Tighter vertical rhythm on phones; sm+ stays identical to Section's default.
const HOME_SECTION = "py-7 sm:py-14";

// Horizontal snap-scroll strip with next-card peek below sm; sm+ uses the grid.
const MOBILE_SNAP_STRIP =
  "max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:gap-3.5 max-sm:overflow-x-auto max-sm:px-4 max-sm:pt-2 max-sm:pb-3 max-sm:[&>*]:w-[84%] max-sm:[&>*]:shrink-0 max-sm:[&>*]:snap-start max-sm:[&>*:only-child]:w-full";

function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <SiteLink
      href={href}
      className="group mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3 sm:mt-8"
    >
      {children}
      <ArrowRight
        aria-hidden="true"
        className="size-5 transition-transform motion-safe:group-hover:translate-x-1 motion-safe:group-active:translate-x-1"
      />
    </SiteLink>
  );
}

async function Announcement({
  competitions,
}: {
  competitions: readonly CompetitionView[];
}) {
  const t = await getTranslations("home.announcement");
  const now = await cachedNow();
  const a = activeAnnouncement(openAnnouncement(competitions, now), now);
  if (!a) return null;
  return (
    <aside
      aria-label={t("link")}
      className="bg-yellow-100 text-neutral-900 dark:bg-yellow-950 dark:text-yellow-50"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm sm:px-6 sm:text-base">
        <p className="flex items-start gap-2 font-semibold sm:items-center">
          <Megaphone
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 sm:mt-0 sm:size-5"
          />
          {t("text", { name: a.name, closes: new Date(a.expiresAt) })}
        </p>
        <SiteLink
          href={slugHref("competition", a.slug)}
          className="inline-flex min-h-11 items-center underline decoration-2 underline-offset-4 active:opacity-80"
        >
          {t("link")}
        </SiteLink>
      </div>
    </aside>
  );
}

// A build-time shell can be replaced by the live CMS document. It displays
// the current kindness tip, but its month controls appear only in the live
// content so there are never two competing radio groups during streaming.
type BlockProps = HomePage & {
  events: readonly PublicEvent[];
  competitions: readonly CompetitionView[];
  streamingFallback?: true;
};

// The hero's columns and its photo's column. The sleeping dog's layer uses
// them too, so the dog keeps to the photo's lower-left corner.
const HERO_COLUMNS =
  "mx-auto max-w-7xl px-4 sm:px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16";
const HERO_PHOTO_COLUMN = "mx-auto w-full max-w-xl lg:mr-3 lg:max-w-none";

async function Hero({ home }: { home: HomeLayout }) {
  const t = await getTranslations("home");
  const { hero } = home;
  const kitten = siteArtIfMade("living-kitten-peek");
  // Nobody in a hurry should have to look for this: above the buttons on a
  // phone, whose first screen has no room for more.
  const hurtAnimal = (className: string) => (
    <p className={className}>
      <SiteLink href={ROUTES.hurtAnimal.path} className={inlineLink}>
        {t("hurtAnimal")}
      </SiteLink>
    </p>
  );
  return (
    <section
      aria-labelledby="home-title"
      className="relative section-band [--band-colour:var(--surface-muted)]"
    >
      {/* Tile field: a few loose logo-colour tiles, decorative. Only this
          layer clips, so the text and buttons can never be cut off. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <span className="absolute bottom-5 left-[4%] hidden size-5 -rotate-6 rounded-[22%] bg-teal-400 sm:block" />
        <span className="absolute right-[6%] bottom-8 hidden size-4 rotate-6 rounded-[22%] bg-pink-400 sm:block" />
        {/* An Indie dog naps on the band's floor, its tail tucked under the
            photo's lower-left corner and its head clear of the caption and
            the buttons (any wider and an ear runs into the caption). It
            wakes over the first 40% of a screen of scroll. Only from xl:
            narrower, it would cover the teal tile, crowd the buttons or
            float below the caption, and on tablets it would lie below the
            fold. Screen readers skip this whole layer. */}
        <div className={cn(HERO_COLUMNS, "hidden h-full xl:grid")}>
          <div
            className={cn(HERO_PHOTO_COLUMN, "relative h-full lg:col-start-2")}
          >
            <span className="absolute bottom-0 -left-28 w-30">
              <LivingIllustration
                id="living-dog"
                trigger="page"
                decorative
                className="w-full"
              />
            </span>
          </div>
        </div>
      </div>
      <div
        className={cn(
          "relative grid grid-cols-[minmax(0,1fr)] items-center gap-5 py-4 sm:gap-12 sm:py-16 lg:py-16",
          HERO_COLUMNS
        )}
      >
        <div>
          <Eyebrow tile="green">{hero.eyebrow}</Eyebrow>
          <h1
            id="home-title"
            className="mt-2 font-display text-[clamp(2rem,1.25rem+3.75vw,2.75rem)] leading-[1.05] font-extrabold text-balance text-ink sm:mt-4 sm:text-display lg:text-[4.5rem]"
          >
            {hero.heading}
          </h1>
          <p className="mt-3 max-w-prose text-base text-ink-muted max-sm:leading-6 sm:mt-6 sm:text-lead">
            {hero.subheading}
          </p>
          {hurtAnimal("mt-1 sm:hidden")}
          <div className="mt-2 flex flex-wrap gap-2.5 sm:mt-8 sm:gap-3">
            <ButtonLink
              href={hero.primaryCta.href}
              size="lg"
              className="max-sm:min-h-11 max-sm:px-5 max-sm:py-1.5 max-sm:text-base"
            >
              {hero.primaryCta.label}
            </ButtonLink>
            {hero.secondaryCta ? (
              <ButtonLink
                href={hero.secondaryCta.href}
                variant="secondary"
                size="lg"
                className="max-sm:min-h-11 max-sm:px-5 max-sm:py-1.5 max-sm:text-base"
              >
                {hero.secondaryCta.label}
              </ButtonLink>
            ) : null}
          </div>
          {hurtAnimal("mt-4 max-sm:hidden")}
        </div>
        <div
          className={cn(
            "relative",
            HERO_PHOTO_COLUMN,
            // Room for the kitten, below the header or the buttons.
            kitten && "mt-7"
          )}
        >
          <Photo
            id={hero.imageAssetId}
            sizes="(min-width: 1280px) 560px, (min-width: 1024px) 44vw, min(92vw, 576px)"
            preload
            frame="red"
            frameCorner="top-right"
            caption={hero.caption || undefined}
            className="aspect-16/10 shadow-warm ring-6 ring-surface sm:aspect-4/3 sm:ring-8"
            figureClassName="lg:rotate-1"
            topper={
              <LivingBurst
                art={kitten}
                peek
                className="absolute right-10 bottom-full w-[64px] sm:right-24 sm:w-[96px]"
              />
            }
          />
          {hero.note ? (
            <p
              aria-hidden="true"
              className="absolute -top-4 -left-2 hidden -rotate-6 rounded-2xl bg-yellow-300 px-4 py-1.5 font-hand text-lead text-neutral-900 shadow-warm sm:block lg:-left-6"
            >
              {hero.note}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

// One logo tile colour per card, all six different. Where it is free, a card
// keeps its destination's own hue (competitions pink, schools green).
const QUICK_LINKS = [
  {
    route: ROUTES.competitions,
    icon: Trophy,
    key: "competitions",
    hue: "pink",
  },
  { route: ROUTES.schools, icon: School, key: "schools", hue: "green" },
  { route: ROUTES.events, icon: CalendarDays, key: "events", hue: "teal" },
  { route: ROUTES.gallery, icon: Palette, key: "gallery", hue: "yellow" },
  { route: ROUTES.ngos, icon: PawPrint, key: "ngos", hue: "blue" },
  { route: ROUTES.adopt, icon: Heart, key: "adopt", hue: "red" },
] as const;

// Static class strings so Tailwind sees every one.
const QUICK_LINK_ICON: Record<TileHue, string> = {
  red: "bg-section-red text-section-red-heading",
  green: "bg-section-green text-section-green-heading",
  blue: "bg-section-blue text-section-blue-heading",
  yellow: "bg-section-yellow text-section-yellow-heading",
  teal: "bg-section-teal text-section-teal-heading",
  pink: "bg-section-pink text-section-pink-heading",
};

// The animals behind the first row of cards, one a column: the third column
// comes at lg, the second at 22rem. Later rows have no room above them.
const CARD_PEEKS = [
  { id: "peek-puppy", className: undefined },
  { id: "peek-sparrow", className: "hidden min-[22rem]:block" },
  { id: "peek-cow", className: "hidden lg:block" },
] as const;

/** The busiest visitor journeys are discoverable before the long CMS
 * sections. Empty list-backed modules (like events) stay out of this grid
 * until they have published items. */
async function QuickLinks({ hasEvents }: { hasEvents: boolean }) {
  const [t, tn] = await Promise.all([
    getTranslations("home.quickLinks"),
    getTranslations("nav.links"),
  ]);
  const links = hasEvents
    ? QUICK_LINKS
    : QUICK_LINKS.filter(({ key }) => key !== "events");
  const peeks = CARD_PEEKS.map((peek) => ({
    ...peek,
    art: siteArtIfMade(peek.id),
  }));
  return (
    <Section labelledBy="home-next" width="wide" className={HOME_SECTION}>
      <SectionHeading
        id="home-next"
        eyebrow={t("eyebrow")}
        tile="blue"
        title={t("title")}
        lead={t("lead")}
      />
      <ul
        className={cn(
          "mt-5 grid grid-cols-1 gap-2.5 min-[22rem]:grid-cols-2 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3",
          peeks[0]?.art && "mt-12 sm:mt-16"
        )}
      >
        {links.map(({ route, icon: Icon, key, hue }, i) => (
          <li key={key} className="relative isolate flex min-w-0">
            <CardPeek
              art={peeks[i]?.art ?? null}
              className={peeks[i]?.className}
            />
            <SiteLink
              href={route.path}
              className="group flex w-full min-w-0 flex-col items-start gap-2 rounded-2xl border-2 border-border bg-surface p-3.5 shadow-warm transition-[translate,scale,border-color,background-color] duration-200 ease-out hover:border-border-strong active:border-ink active:bg-surface-muted motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98] sm:flex-row sm:gap-4 sm:rounded-3xl sm:p-6"
            >
              <span
                className={cn(
                  "hidden size-9 shrink-0 items-center justify-center rounded-[22%] min-[22rem]:flex sm:size-12",
                  QUICK_LINK_ICON[hue]
                )}
              >
                <Icon aria-hidden="true" className="size-4 sm:size-6" />
              </span>
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block font-display text-base leading-tight font-bold text-ink decoration-2 underline-offset-4 group-hover:underline group-active:underline sm:text-h4">
                  {tn(key)}
                </span>
                <span className="mt-1 block text-xs max-sm:leading-snug text-ink-muted sm:mt-1.5 sm:text-body">
                  {t(key)}
                </span>
              </span>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 hidden size-5 shrink-0 text-link transition-transform motion-safe:group-hover:translate-x-1 motion-safe:group-active:translate-x-1 sm:block"
              />
            </SiteLink>
          </li>
        ))}
      </ul>
    </Section>
  );
}

async function Competitions({ competitions }: BlockProps) {
  const t = await getTranslations("home.competitions");
  const list = homeCompetitions(competitions);
  const puppy = siteArtIfMade("living-puppy-bow");
  return (
    <Section
      labelledBy="home-comps"
      width="wide"
      hue="pink"
      className={HOME_SECTION}
    >
      <div className={puppy ? "flex flex-wrap items-end gap-3" : undefined}>
        <SectionHeading
          id="home-comps"
          eyebrow={t("eyebrow")}
          tile="pink"
          title={t("title")}
          lead={list.length > 0 ? t("lead") : undefined}
          className={puppy ? "min-w-0 flex-[1_1_16rem]" : undefined}
        />
        <LivingBurst
          art={puppy}
          className="ms-auto w-[72px] shrink-0 sm:w-[112px]"
        />
      </div>
      {list.length > 0 ? (
        <>
          <ul
            className={cn(
              "mt-5 sm:mt-10 sm:grid sm:grid-cols-2 sm:gap-6 lg:grid-cols-3",
              MOBILE_SNAP_STRIP
            )}
          >
            {list.map((c) => (
              <li key={c.slug} className="flex min-w-0">
                <CompetitionCard
                  competition={c}
                  headingLevel={3}
                  className="w-full"
                />
              </li>
            ))}
            {list.length < 3 ? (
              <li className="flex min-w-0">
                <SiteLink
                  href={ROUTES.competitions.path}
                  className="group flex w-full flex-col items-start justify-end gap-4 rounded-3xl border-2 border-dashed border-border-strong bg-section-pink p-6 transition-[border-color,translate,scale] hover:border-ink active:border-ink active:brightness-95 dark:active:brightness-110 motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98]"
                >
                  <span aria-hidden="true" className="flex gap-1.5">
                    <TileMarker hue="pink" size="lg" />
                    <TileMarker hue="yellow" size="lg" />
                  </span>
                  <span className="max-w-full font-display text-h4 leading-tight font-bold text-ink">
                    {t("moreTitle")}
                  </span>
                  <span className="inline-flex min-h-11 max-w-full items-center gap-2 font-semibold text-link underline decoration-2 underline-offset-4 group-active:text-link-hover">
                    <span className="min-w-0">{t("all")}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className="size-5 shrink-0 transition-transform motion-safe:group-hover:translate-x-1 motion-safe:group-active:translate-x-1"
                    />
                  </span>
                </SiteLink>
              </li>
            ) : null}
          </ul>
          {list.length >= 3 ? (
            <MoreLink href={ROUTES.competitions.path}>{t("all")}</MoreLink>
          ) : null}
        </>
      ) : (
        <ExplainState
          title={t("emptyTitle")}
          headingLevel="h3"
          back={{ href: ROUTES.schools.path, label: t("emptyBack") }}
          art="wait-horizon-myna"
          className="mt-6 max-w-3xl sm:mt-10"
        >
          <p>{t("emptyBody")}</p>
        </ExplainState>
      )}
    </Section>
  );
}

async function HowItWorks() {
  const t = await getTranslations("home.how");
  return (
    <Section
      labelledBy="home-how"
      width="wide"
      tone="tint"
      hue="green"
      className={HOME_SECTION}
    >
      <div className="flex flex-wrap items-end gap-3">
        <SectionHeading
          id="home-how"
          eyebrow={t("eyebrow")}
          tile="green"
          title={t("title")}
          lead={t("lead")}
          className="min-w-0 flex-[1_1_16rem]"
        />
        <Illustration
          id="sticker-palm-squirrel"
          sizes="(min-width: 640px) 96px, 64px"
          decorative
          className="pointer-events-none ms-auto w-[64px] max-w-full shrink-0 sm:w-[96px]"
        />
      </div>
      <TwoDoors id="home-doors" headingLevel={3} className="mt-6 sm:mt-10" />
      <JudgingPath compact headingLevel={3} className="mt-8 sm:mt-12" />
    </Section>
  );
}

async function WhyChildren() {
  const t = await getTranslations("home.why");
  return (
    <Section
      labelledBy="home-why"
      width="wide"
      hue="red"
      className={HOME_SECTION}
    >
      <div className="grid grid-cols-1 gap-6 sm:gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-16">
        <div>
          <SectionHeading
            id="home-why"
            eyebrow={t("eyebrow")}
            tile="red"
            title={t("title")}
          />
          <p className="mt-3 max-w-prose text-base text-ink-muted sm:mt-5 sm:text-lead">
            {t("body")}
          </p>
        </div>
        <QuoteFigure id="Q32a" hue="red" />
      </div>
    </Section>
  );
}

async function Gallery() {
  const t = await getTranslations("home.gallery");
  return (
    <Section
      labelledBy="home-gallery"
      width="wide"
      tone="tint"
      hue="pink"
      className={HOME_SECTION}
    >
      <SectionHeading
        id="home-gallery"
        eyebrow={t("eyebrow")}
        tile="pink"
        title={t("title")}
        lead={t("lead")}
      />
      <Live fallback={[]} load={() => as(PUBLIC_READER).featuredGalleryItems()}>
        {(items) => (
          <ArtworkCards items={items} priority={false} railOnMobile />
        )}
      </Live>
      <ButtonLink className="mt-4 sm:mt-6" href="/gallery" prefetch={false}>
        {(await getTranslations("gallery"))("viewAll")}
      </ButtonLink>
      <CertificatePreview headingLevel={3} className="mt-8 sm:mt-20" />
    </Section>
  );
}

async function Impact({ home, impact }: BlockProps) {
  const t = await getTranslations("home.impact");
  const counters = impact?.counters.length
    ? {
        ...impact,
        counters: impact.counters.filter((c) =>
          home.counterKeys.includes(c.key)
        ),
      }
    : null;
  return (
    <Section
      labelledBy="home-impact"
      width="wide"
      hue="teal"
      className={HOME_SECTION}
    >
      <SectionHeading
        id="home-impact"
        eyebrow={t("eyebrow")}
        tile="teal"
        title={t("title")}
        lead={t("lead")}
      />
      {counters ? (
        <ImpactCounters
          impact={counters}
          sample={isSampleContentEnabled()}
          headingLevel={3}
          className="mt-5 sm:mt-10"
        />
      ) : (
        <p className="mt-4 max-w-prose text-body text-ink sm:mt-6">
          {t("emptyBody")}
        </p>
      )}
      <MoreLink href={ROUTES.impact.path}>{t("how")}</MoreLink>
    </Section>
  );
}

// Doodles by the Stories heading: on phones and tablets one sits in the band's
// top padding, above the heading's right end; from lg, where the heading
// leaves the right side of the row empty, three sit there.
const STORY_STICKERS = [
  {
    id: "sticker-puppy",
    className:
      "-top-7 right-1 w-9 sm:-top-14 sm:w-12 lg:top-1 lg:right-6 lg:w-16",
    tilt: -8,
  },
  {
    id: "sticker-kitten",
    className: "hidden lg:top-22 lg:right-26 lg:block lg:w-14",
    tilt: 10,
  },
  {
    id: "sticker-sparrow-bowl",
    className: "hidden lg:-top-6 lg:right-40 lg:block lg:w-14",
    tilt: -12,
  },
] as const satisfies readonly Sticker[];

async function Stories() {
  const [t, posts] = await Promise.all([
    getTranslations("home.stories"),
    loadLatestPublishedPosts(3),
  ]);
  return (
    <Section
      labelledBy="home-stories"
      width="wide"
      tone="tint"
      hue="yellow"
      className={HOME_SECTION}
    >
      <div className="relative">
        <StickerScatter stickers={STORY_STICKERS} />
        <SectionHeading
          id="home-stories"
          eyebrow={t("eyebrow")}
          tile="yellow"
          title={t("title")}
          lead={t("lead")}
        />
      </div>
      <ul
        className={cn(
          "mt-5 sm:mt-10 sm:grid sm:grid-cols-2 sm:gap-6 lg:grid-cols-3",
          MOBILE_SNAP_STRIP
        )}
      >
        {posts.map((story) => (
          <li key={story.slug} className="flex min-w-0">
            <StoryCard story={story} headingLevel={3} className="w-full" />
          </li>
        ))}
      </ul>
      <MoreLink href={ROUTES.stories.path}>{t("all")}</MoreLink>
    </Section>
  );
}

async function Seasonal({ streamingFallback }: BlockProps) {
  const t = await getTranslations("home.seasonal");
  return (
    <Section width="wide" hue="teal" className={HOME_SECTION}>
      <SeasonalCard
        id={streamingFallback ? "home-seasonal-fallback" : "home-seasonal"}
        headingLevel={2}
        interactive={!streamingFallback}
      />
      <MoreLink href={ROUTES.awareness.path}>{t("more")}</MoreLink>
    </Section>
  );
}

async function Badges() {
  const t = await getTranslations("home.badges");
  return (
    <Section
      labelledBy="home-badges"
      width="wide"
      tone="tint"
      hue="blue"
      className={HOME_SECTION}
    >
      <Eyebrow tile="blue" className="mb-2 sm:mb-3">
        {t("eyebrow")}
      </Eyebrow>
      <BadgeConstellation id="home-badges" headingLevel={2} />
      <MoreLink href={ROUTES.about.path}>{t("more")}</MoreLink>
    </Section>
  );
}

async function Donate() {
  const t = await getTranslations("home.donate");
  return (
    <Section
      labelledBy="home-donate"
      width="wide"
      hue="red"
      className={HOME_SECTION}
    >
      <div className="relative rounded-3xl bg-section-red p-5 sm:p-10 lg:p-14">
        {/* In flow on phones, so the tiles can't cover the eyebrow. */}
        <div
          aria-hidden="true"
          className="flex justify-end gap-1.5 max-sm:mb-2 sm:absolute sm:top-6 sm:right-6"
        >
          <TileMarker hue="red" size="lg" />
          <TileMarker hue="green" size="lg" />
          <TileMarker hue="blue" size="lg" />
        </div>
        <SectionHeading
          id="home-donate"
          eyebrow={t("eyebrow")}
          tile="red"
          title={t("title")}
          lead={t("body")}
        />
        <ButtonLink
          href={ROUTES.donate.path}
          size="lg"
          className="mt-5 sm:mt-8"
        >
          {t("cta")}
        </ButtonLink>
      </div>
    </Section>
  );
}

// Darwin's line is about young animals playing, so the prints are puppies
// and kittens at play, three of each.
const JOY_PHOTOS = [
  ["kittens-basket-guwahati", "basket"],
  ["dogs-lalbagh-play", "mum"],
  ["kittens-play-lalakapa", "wrestle"],
  ["kitten-tree-peekaboo", "peekaboo"],
  ["puppies-kerala-grass", "slipper"],
  ["puppy-white-running", "running"],
] as const satisfies readonly (readonly [SiteImageId, string])[];

// Doodles round the joy heading, never on the prints: two in the band's top
// padding; from lg a sketchbook in the empty top of the right-hand column.
const JOY_STICKERS = [
  {
    id: "sticker-diya",
    className: "-top-7 right-2 w-10 sm:-top-13 sm:w-14",
    tilt: 12,
  },
  {
    id: "sticker-marigold",
    className: "-top-10 right-20 hidden w-10 sm:-top-14 sm:right-24 sm:block",
    tilt: -10,
  },
  {
    id: "sticker-sketchbook",
    className: "hidden lg:top-0 lg:-right-24 lg:block lg:w-14",
    tilt: 6,
  },
] as const satisfies readonly Sticker[];

async function Joy() {
  const t = await getTranslations("home.joy");
  return (
    <Section
      labelledBy="home-joy"
      width="wide"
      tone="tint"
      hue="yellow"
      className={HOME_SECTION}
    >
      <HappyMosaic
        layout="around"
        tiles={JOY_PHOTOS.map(([id, key]) => ({
          id,
          caption: t(`photos.${key}`),
        }))}
      >
        <div className="relative">
          <StickerScatter stickers={JOY_STICKERS} />
          <SectionHeading
            id="home-joy"
            eyebrow={t("eyebrow")}
            tile="yellow"
            title={t("title")}
          />
        </div>
        <QuoteFigure id="Q36" hue="yellow" size="md" className="mt-4 sm:mt-8" />
      </HappyMosaic>
    </Section>
  );
}

async function Events({ events }: BlockProps) {
  if (events.length === 0) return null;
  const [t, te] = await Promise.all([
    getTranslations("home.events"),
    getTranslations("events"),
  ]);
  return (
    <Section
      labelledBy="home-events"
      width="wide"
      hue="green"
      className={HOME_SECTION}
    >
      <SectionHeading
        id="home-events"
        eyebrow={t("eyebrow")}
        tile="green"
        title={t("title")}
        lead={t("lead")}
      />
      <ul
        className={cn(
          "mt-5 sm:mt-10 sm:grid sm:grid-cols-2 sm:gap-6",
          MOBILE_SNAP_STRIP
        )}
      >
        {events.map((event) => (
          <li
            key={event.id}
            className="min-w-0 rounded-3xl border-2 border-border bg-surface p-4 shadow-warm max-sm:flex max-sm:flex-col sm:p-6"
          >
            <h3 className="text-h4 text-ink wrap-anywhere">{event.title}</h3>
            <EventInfo event={event} />
            <ButtonLink
              className="mt-4 self-start sm:mt-5"
              href={slugHref("event", event.slug)}
            >
              {te("view", { title: event.title })}
            </ButtonLink>
          </li>
        ))}
      </ul>
      <MoreLink href={ROUTES.events.path}>{t("all")}</MoreLink>
    </Section>
  );
}

const SECTIONS: Record<
  HomeSectionKey,
  (props: BlockProps) => ReactNode | Promise<ReactNode>
> = {
  competitions: Competitions,
  howItWorks: HowItWorks,
  whyChildren: WhyChildren,
  gallery: Gallery,
  impact: Impact,
  stories: Stories,
  seasonal: Seasonal,
  badges: Badges,
  donate: Donate,
  joy: Joy,
  events: Events,
};

function HomeContent(page: BlockProps) {
  return (
    <>
      <Announcement competitions={page.competitions} />
      {page.preview ? (
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <CmsDraftPreview {...page.preview} />
        </div>
      ) : null}
      <Hero home={page.home} />
      <QuickLinks hasEvents={page.events.length > 0} />
      {visibleSections(page.home).map((key) => {
        const Block = SECTIONS[key];
        return <Block key={key} {...page} />;
      })}
    </>
  );
}

async function loadLiveHome(): Promise<BlockProps> {
  const [page, events, competitions] = await Promise.all([
    loadHomePage(),
    liveHomeEvents(),
    liveHomeCompetitions(),
  ]);
  return { ...page, events, competitions };
}

async function loadPublishedHome(): Promise<BlockProps | null> {
  const [page, events, competitions] = await Promise.all([
    loadPublishedHomePage(),
    publishedHomeEvents(),
    publishedHomeCompetitions(),
  ]);
  if (!page || events === null || competitions === null) return null;
  return { ...page, events, competitions };
}

// The hero and sections come from the published home document. The static
// shell renders it once the server has regenerated the page, so the hero
// and its buttons are painted once; until then (the build's shell, which
// has no database) and in Draft Mode, the shell holds the seed copy and
// the document streams in at request time (see Live).
export default function Page() {
  return (
    <Live<BlockProps>
      fallback={{
        ...seedHomePage(),
        events: [],
        competitions: [],
        streamingFallback: true,
      }}
      load={loadLiveHome}
      published={loadPublishedHome}
    >
      {(page) => <HomeContent {...page} />}
    </Live>
  );
}
