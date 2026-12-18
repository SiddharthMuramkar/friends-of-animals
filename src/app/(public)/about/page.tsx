import { Brush, Eye, Sprout } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StickerScatter } from "@/components/art/sticker-scatter";
import { BadgeConstellation } from "@/components/showcase/badge-constellation";
import { HappyMosaic } from "@/components/showcase/happy-mosaic";
import { KindnessChain } from "@/components/showcase/kindness-chain";
import { NotAShelter } from "@/components/showcase/not-a-shelter";
import { QuoteFigure } from "@/components/showcase/quote-figure";
import { ButtonLink } from "@/components/site/button-link";
import { Disclosure } from "@/components/site/disclosure";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Photo } from "@/components/site/photo";
import { LegalBlockView } from "@/components/legal/legal-text";
import { Placeholder } from "@/components/site/placeholder";
import { CmsDraftPreview } from "@/app/_components/cms-draft-preview";
import { Live } from "@/components/site/live";
import { Section } from "@/components/site/section";
import { TileDivider, TileMarker } from "@/components/site/tile";
import type { SiteImageId } from "@/lib/images";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { isFactShown } from "@/lib/site";
import { cn } from "@/lib/utils";
import {
  type AboutPage,
  loadAboutPage,
  seedAboutPage,
} from "@/server/modules/cms/site-pages";

import { EasyRead } from "@/components/site/easy-read";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("about.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.about.path,
  });
}

// One icon per step of the about document's three, in order.
const HOW = [
  { key: "create", Icon: Brush, tile: "bg-blue-700 text-white" },
  { key: "share", Icon: Eye, tile: "bg-pink-400 text-neutral-900" },
  { key: "grow", Icon: Sprout, tile: "bg-green-700 text-white" },
] as const;

// The neighbours at the heart of it: one dog, two cats.
const HOW_PHOTOS = [
  ["cat-roof-bougainvillea", "roof"],
  ["dog-thrissur-happy-white", "ears"],
  ["cat-stretch-ahmedabad", "paws"],
] as const satisfies readonly (readonly [SiteImageId, string])[];

const PEOPLE_TILES = [
  "red",
  "green",
  "blue",
  "yellow",
  "teal",
  "pink",
] as const;

// Mobile-only tightening for /about quotes: keeps desktop (>= sm) untouched.
const COMPACT_QUOTE_BASE =
  "max-sm:gap-x-3 max-sm:[&>span]:size-9 max-sm:[&>span]:pt-2 max-sm:[&>span]:text-4xl max-sm:[&_figcaption]:mt-1.5";
const COMPACT_QUOTE_LG = `${COMPACT_QUOTE_BASE} max-sm:[&_blockquote_p]:text-h4`;
const COMPACT_QUOTE_MD = `${COMPACT_QUOTE_BASE} max-sm:[&_blockquote_p]:text-lead`;

// The copy comes from the published about document, read at request
// time; the static shell holds the seed copy (see Live).
export default function Page() {
  return (
    <Live fallback={seedAboutPage()} load={loadAboutPage}>
      {(page) => <AboutContent {...page} />}
    </Live>
  );
}

async function AboutContent({ about, facts, preview }: AboutPage) {
  const t = await getTranslations("about");

  return (
    <>
      <Section
        hue="blue"
        tone="tint"
        width="wide"
        className="py-8 sm:py-16 lg:py-20"
      >
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 max-sm:gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-14">
          <div>
            <PageHeader
              eyebrow={about.hero.eyebrow}
              tile="blue"
              title={about.hero.title}
              lead={about.hero.lead}
            />
            {preview ? <CmsDraftPreview {...preview} /> : null}
            <EasyRead
              label={t("easyLabel")}
              className="mt-6 max-sm:mt-4 max-sm:p-4"
            >
              <p>{about.hero.easy}</p>
            </EasyRead>
          </div>
          {/* On phones a half-width print, smaller than the lead text, so
              text stays the LCP element (see /contact). */}
          <Photo
            id="dogs-pariah-yelahanka-park"
            sizes="(min-width: 1280px) 520px, (min-width: 1024px) 42vw, (min-width: 640px) 92vw, 46vw"
            preload
            frame="blue"
            frameCorner="bottom-left"
            className="aspect-4/3 shadow-warm"
            figureClassName="ml-auto mr-2 w-1/2 -rotate-2 sm:mx-0 sm:mr-0 sm:w-full sm:rotate-0"
          />
        </div>
      </Section>

      {/* Opener: Article 51A(g), in English and Hindi, and what it means. */}
      <Section
        labelledBy="about-duty"
        width="wide"
        hue="blue"
        className="max-sm:py-8"
      >
        <SectionHeading
          id="about-duty"
          eyebrow={about.duty.eyebrow}
          tile="blue"
          title={about.duty.title}
          lead={about.duty.body}
          className="max-sm:[&>h2+p]:mt-2.5"
        />
        <div className="mt-10 grid grid-cols-1 gap-10 max-sm:mt-5 max-sm:gap-5 lg:grid-cols-2 lg:gap-14">
          <QuoteFigure id="Q01" hue="blue" className={COMPACT_QUOTE_LG} />
          <QuoteFigure
            id="Q02"
            hue="green"
            size="md"
            className={COMPACT_QUOTE_MD}
          />
        </div>
        <p className="mt-12 max-w-prose text-lead text-ink max-sm:mt-5 max-sm:text-body">
          {about.duty.court}
        </p>
        <QuoteFigure
          id="Q03"
          hue="red"
          size="md"
          className={cn("mt-6 max-w-3xl max-sm:mt-3", COMPACT_QUOTE_MD)}
        />
      </Section>

      {/* Vision and mission, in FOA's own words. */}
      <Section width="wide" tone="tint" hue="blue" className="max-sm:py-8">
        <div className="grid grid-cols-1 gap-6 max-sm:gap-4 md:grid-cols-2">
          {(
            [
              ["visionTitle", "vision", "yellow"],
              ["missionTitle", "mission", "teal"],
            ] as const
          ).map(([title, body, tile]) => (
            <div
              key={body}
              className="rounded-3xl border-2 border-border bg-surface p-6 shadow-warm max-sm:p-4 sm:p-8"
            >
              <h2 className="flex items-center gap-3 text-h3 max-sm:gap-2.5 max-sm:text-h4">
                <TileMarker hue={tile} size="lg" className="max-sm:size-5" />
                <span className="min-w-0">{about.vision[title]}</span>
              </h2>
              <p className="mt-4 font-display text-h5 leading-snug font-semibold text-ink max-sm:mt-2.5 max-sm:text-lead">
                {about.vision[body]}
              </p>
            </div>
          ))}
        </div>
      </Section>

      {/* Why compassion is a skill. */}
      <Section
        labelledBy="about-skill"
        width="wide"
        hue="blue"
        className="max-sm:py-8"
      >
        <div className="grid grid-cols-1 gap-10 max-sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-16">
          <Photo
            id="cat-lentils-west-bengal"
            sizes="(min-width: 1280px) 560px, (min-width: 1024px) 40vw, 92vw"
            frame="green"
            frameCorner="top-left"
            className="aspect-square max-sm:aspect-16/10"
            figureClassName="order-last lg:order-first"
          />
          <div>
            <SectionHeading
              id="about-skill"
              eyebrow={about.skill.eyebrow}
              tile="green"
              title={about.skill.title}
            />
            <EasyRead
              label={t("easyLabel")}
              className="mt-6 max-sm:mt-4 max-sm:p-4"
            >
              <p>{about.skill.easy}</p>
            </EasyRead>
            <div className="mt-6 max-w-prose space-y-4 text-body text-ink max-sm:mt-4">
              {about.skill.body.map((block, k) => (
                <LegalBlockView key={k} block={block} />
              ))}
            </div>
            <Disclosure
              summary={about.skill.detailSummary}
              className="mt-6 max-w-prose max-sm:mt-4"
            >
              {about.skill.detail.map((block, k) => (
                <LegalBlockView key={k} block={block} />
              ))}
            </Disclosure>
          </div>
        </div>
      </Section>

      {/* Ashoka heritage strip. */}
      <Section
        labelledBy="about-ashoka"
        width="default"
        tone="tint"
        hue="yellow"
        className="max-sm:py-8"
      >
        <div className="grid grid-cols-1 gap-10 max-sm:gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-14">
          <SectionHeading
            id="about-ashoka"
            eyebrow={about.ashoka.eyebrow}
            tile="yellow"
            title={about.ashoka.title}
            lead={about.ashoka.body}
            className="max-sm:[&>h2+p]:mt-2.5"
          />
          <QuoteFigure
            id="Q11"
            hue="yellow"
            size="md"
            className={COMPACT_QUOTE_MD}
          />
        </div>
      </Section>

      {/* How FOA works: creativity → awareness → compassion, drawn as a
          chain first. A sketchbook in the top corner, clear of the eyebrow
          and the heading; from lg, where the heading wraps and leaves the
          corner free, a marigold beside it. */}
      <Section
        labelledBy="about-how"
        width="wide"
        hue="blue"
        className="max-sm:py-8"
        innerClassName="relative"
      >
        <StickerScatter
          stickers={[
            {
              id: "sticker-sketchbook",
              className: "-top-10 right-[5%] w-12 sm:-top-14 sm:w-16",
              tilt: -10,
            },
            {
              id: "sticker-marigold",
              className: "-top-5 right-[17%] hidden w-16 lg:block",
              tilt: 12,
            },
          ]}
        />
        <SectionHeading
          id="about-how"
          eyebrow={about.how.eyebrow}
          tile="blue"
          title={about.how.title}
        />
        <KindnessChain className="mt-10 max-sm:mt-5" />
        <ol
          aria-labelledby="about-how"
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable snap strip on phones (WCAG 2.1.1)
          tabIndex={0}
          className="mt-10 grid grid-cols-1 gap-6 max-sm:-mx-4 max-sm:mt-5 max-sm:flex max-sm:snap-x max-sm:scroll-px-4 max-sm:gap-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pt-2 max-sm:pb-2 max-sm:[&>*]:w-[82%] max-sm:[&>*]:shrink-0 max-sm:[&>*]:snap-start md:grid-cols-3"
        >
          {HOW.map(({ key, Icon, tile }, i) => (
            <li
              key={key}
              className="relative rounded-3xl border-2 border-border bg-surface p-6 shadow-warm max-sm:p-5"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-14 place-items-center rounded-[22%] max-sm:size-12",
                  tile
                )}
              >
                <Icon className="size-7 max-sm:size-6" strokeWidth={2.25} />
              </span>
              <h3 className="mt-4 text-h4 max-sm:mt-3">
                {about.how.steps[i].title}
              </h3>
              <p className="mt-2 text-body text-ink-muted max-sm:mt-1.5">
                {about.how.steps[i].body}
              </p>
            </li>
          ))}
        </ol>
        <h3 className="mt-16 flex items-center gap-3 text-h3 max-sm:mt-8 sm:mt-20">
          <TileMarker hue="yellow" size="lg" />
          <span className="min-w-0">{t("how.photos.title")}</span>
        </h3>
        <HappyMosaic
          layout="row3"
          tiles={HOW_PHOTOS.map(([id, key]) => ({
            id,
            caption: t(`how.photos.${key}`),
          }))}
          className="mt-10 max-sm:mt-5"
        />
      </Section>

      {/* Stakeholders and the not-a-shelter diagram. */}
      <Section
        labelledBy="about-people"
        width="wide"
        tone="tint"
        hue="blue"
        className="max-sm:py-8"
      >
        <SectionHeading
          id="about-people"
          eyebrow={about.people.eyebrow}
          tile="teal"
          title={about.people.title}
          lead={about.people.lead}
          className="max-sm:[&>h2+p]:mt-2.5"
        />
        <ul className="mt-8 flex flex-wrap gap-3 max-sm:mt-4 max-sm:gap-2">
          {/* Items may repeat (the schema allows it), so key by place. */}
          {about.people.items.map((item, i) => (
            <li
              key={i}
              className="inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-full border-2 border-border bg-surface px-4 py-2 font-semibold text-ink max-sm:min-h-0 max-sm:gap-2 max-sm:px-3 max-sm:py-1.5 max-sm:text-sm"
            >
              <TileMarker
                hue={PEOPLE_TILES[i % PEOPLE_TILES.length]}
                size="sm"
              />
              <span className="min-w-0">{item}</span>
            </li>
          ))}
        </ul>
        <TileDivider className="my-14 max-sm:my-6" />
        <SectionHeading
          eyebrow={t("shelter.eyebrow")}
          tile="red"
          title={<span className="text-h3">{t("shelter.title")}</span>}
          lead={t("shelter.lead")}
          className="max-sm:[&>h2+p]:mt-2.5"
        />
        <NotAShelter headingLevel={3} className="mt-10 max-sm:mt-5" />
      </Section>

      {/* Badges. */}
      <Section
        id="badges"
        labelledBy="about-badges"
        width="wide"
        hue="blue"
        className="max-sm:py-8"
      >
        <BadgeConstellation
          id="about-badges"
          headingLevel={2}
          className="max-sm:[&>div>p]:mt-2.5 max-sm:[&>p]:mt-5 max-sm:[&>p]:p-3 max-sm:[&>p]:text-sm max-sm:[&>ul]:-mx-4 max-sm:[&>ul]:mt-5 max-sm:[&>ul]:flex max-sm:[&>ul]:snap-x max-sm:[&>ul]:scroll-px-4 max-sm:[&>ul]:items-start max-sm:[&>ul]:gap-3 max-sm:[&>ul]:overflow-x-auto max-sm:[&>ul]:px-4 max-sm:[&>ul]:pt-2 max-sm:[&>ul]:pb-3 max-sm:[&>ul>li]:w-[62%] max-sm:[&>ul>li]:shrink-0 max-sm:[&>ul>li]:snap-start"
        />
      </Section>

      {/* Six-month objectives. */}
      <Section
        labelledBy="about-objectives"
        width="wide"
        tone="tint"
        hue="blue"
        className="max-sm:py-8"
      >
        <SectionHeading
          id="about-objectives"
          eyebrow={about.objectives.eyebrow}
          tile="green"
          title={about.objectives.title}
        />
        <ol
          aria-labelledby="about-objectives"
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable snap strip on phones (WCAG 2.1.1)
          tabIndex={0}
          className="mt-10 grid grid-cols-1 gap-4 max-sm:-mx-4 max-sm:mt-5 max-sm:flex max-sm:snap-x max-sm:scroll-px-4 max-sm:gap-3 max-sm:overflow-x-auto max-sm:px-4 max-sm:pt-2 max-sm:pb-2 max-sm:[&>*]:w-[78%] max-sm:[&>*]:shrink-0 max-sm:[&>*]:snap-start sm:grid-cols-2 lg:grid-cols-4"
        >
          {about.objectives.items.map((o, i) => (
            <li
              key={o.title}
              className="rounded-3xl border-2 border-border bg-surface p-5 max-sm:p-4"
            >
              <span
                aria-hidden="true"
                className="grid size-10 place-items-center rounded-[22%] bg-blue-700 font-display text-lead font-bold text-white max-sm:size-9 max-sm:text-base"
              >
                {i + 1}
              </span>
              <h3 className="mt-3 font-sans text-h5 font-bold max-sm:mt-2.5 max-sm:text-lead">
                {o.title}
              </h3>
              <p className="mt-1.5 text-sm text-ink-muted">{o.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* Our numbers and accounts: impact and published finances. */}
      <Section
        labelledBy="about-accounts"
        width="default"
        hue="teal"
        className="pb-0 max-sm:pt-8"
      >
        <div className="rounded-3xl border-2 border-border bg-surface p-6 shadow-warm max-sm:p-4 sm:p-8">
          <SectionHeading
            id="about-accounts"
            eyebrow={t("accounts.eyebrow")}
            tile="teal"
            title={t("accounts.title")}
            lead={t("accounts.lead")}
            className="max-sm:[&>h2+p]:mt-2.5"
          />
          <div className="mt-6 flex flex-wrap gap-3 max-sm:mt-4 max-sm:gap-2">
            <ButtonLink href={ROUTES.impact.path} variant="secondary">
              {t("accounts.impactLink")}
            </ButtonLink>
            <ButtonLink href={ROUTES.transparency.path} variant="secondary">
              {t("accounts.transparencyLink")}
            </ButtonLink>
          </div>
        </div>
      </Section>

      {/* Transparency promise and name line. */}
      <Section
        labelledBy="about-promise"
        width="default"
        hue="blue"
        className="max-sm:py-8"
      >
        <div className="rounded-3xl border-2 border-ink bg-surface p-6 shadow-warm max-sm:p-4 sm:p-10">
          <SectionHeading
            id="about-promise"
            eyebrow={about.transparency.eyebrow}
            tile="red"
            title={about.transparency.title}
            lead={about.transparency.body}
            className="max-sm:[&>h2+p]:mt-2.5"
          />
          {isFactShown(facts.registration.type) ||
          isFactShown(facts.registration.number) ? (
            <p className="mt-6 flex flex-wrap items-center gap-2 text-body text-ink max-sm:mt-4">
              {t("transparency.registration")}
              <Placeholder fact={facts.registration.type} />
              <Placeholder fact={facts.registration.number} />
            </p>
          ) : null}
          <div className="mt-8 flex flex-wrap gap-3 max-sm:mt-5 max-sm:gap-2">
            <ButtonLink href={ROUTES.donate.path} variant="secondary">
              {t("transparency.cta")}
            </ButtonLink>
            <ButtonLink href={ROUTES.contact.path} variant="quiet">
              {t("transparency.contact")}
            </ButtonLink>
          </div>
        </div>
        <p className="mt-10 max-w-prose text-sm text-ink-muted max-sm:mt-5">
          {about.name}
        </p>
      </Section>
    </>
  );
}
