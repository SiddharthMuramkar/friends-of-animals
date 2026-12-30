import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { Illustration } from "@/components/art/illustration";
import { Callout } from "@/components/site/callout";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { InPageLink } from "@/components/site/in-page-link";
import { inlineLink, textLink } from "@/components/site/link-styles";
import { PrintButton } from "@/components/site/print-button";
import { ReadToMe } from "@/components/site/read-to-me";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { NEIGHBOURS } from "@/content/awareness/neighbours";
import { siteUrl } from "@/env";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { cn } from "@/lib/utils";

const HUE = ROUTES.classPack.hue;

/** Read out in the first five minutes. */
const FACTS_FROM = ["indie-dog", "street-cat", "house-crow"];

/** In class order, with the minute each part starts and ends. */
const PARTS = [
  { part: "meet", from: 0, to: 5 },
  { part: "rules", from: 5, to: 10 },
  { part: "tree", from: 10, to: 18 },
  { part: "bite", from: 18, to: 23 },
  { part: "sheet", from: 23, to: 30 },
] as const;

const SHEETS = ["plan", "sheet", "poster", "parents"] as const;

const SOURCES = [
  {
    label: "CBSE, circular Acad-95/2025, 24 December 2025",
    url: "https://cbseacademic.nic.in/web_material/Circulars/2025/95_Circular_2025.pdf",
  },
  {
    label:
      "Animal Welfare Board of India, five tips to prevent dog bites: a guide for teachers",
    url: "https://awbi.gov.in/uploads/documents/168207580644Five_tips_to_prevent_dog_bites_guide_for_teachers.pdf",
  },
  {
    label: "NCDC, National Guidelines for Rabies Prophylaxis, 2019",
    url: "https://ncdc.mohfw.gov.in/uploads/pdf/COH14.pdf",
  },
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("classPack.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.classPack.path,
  });
}

function Bullets({ items }: { items: readonly string[] }) {
  return (
    <ul className="mt-2 max-w-prose list-disc space-y-2 pl-6 print:space-y-0.5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** Empty squares to tick with a pen; a screen reader hears only the words. */
function TickList({ items }: { items: readonly string[] }) {
  return (
    <ul className="mt-3 max-w-prose space-y-3">
      {items.map((item) => (
        <li key={item} className="flex gap-3">
          <Box className="mt-0.5" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Box({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-5 shrink-0 border-2 border-ink ${className}`}
    />
  );
}

/**
 * One sheet: a bordered card on screen, and on paper a new page, except for
 * the plan, which follows the pack's title.
 */
function Sheet({
  id,
  title,
  lead,
  children,
}: {
  id: (typeof SHEETS)[number];
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <Section
      id={id}
      hue={HUE}
      labelledBy={`${id}-title`}
      className={cn("print:py-0", id !== "plan" && "break-before-page")}
    >
      <div className="rounded-3xl border-2 border-ink bg-surface px-[min(1rem,5%)] py-6 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <SectionHeading id={`${id}-title`} title={title} lead={lead} />
        {children}
      </div>
    </Section>
  );
}

const SUBHEAD = "mt-6 text-h4 leading-tight print:mt-3 print:text-body";
const LINE = "min-w-24 flex-1 border-b-2 border-ink";

export default async function ClassPackPage() {
  const t = await getTranslations("classPack");
  const list = (key: Parameters<typeof t.raw>[0]) => t.raw(key) as string[];
  const facts = NEIGHBOURS.filter(({ id }) => FACTS_FROM.includes(id));
  const address = `${siteUrl().host}${ROUTES.privacy.path}`;

  return (
    <article data-print-page className="print:text-[11pt] print:leading-snug">
      <Section
        hue={HUE}
        tone="tint"
        className="pt-8 sm:pt-12 print:pt-0 print:pb-3"
      >
        <PageHeader
          eyebrow={t("eyebrow")}
          tile="green"
          title={t("title")}
          lead={t("lead")}
        />
        <div className="mt-6 print:hidden">
          <PrintButton label={t("print")} />
          <p className="mt-3 max-w-prose text-ink-muted">{t("printHint")}</p>
        </div>
        <nav aria-label={t("inside.label")} className="mt-6 print:hidden">
          <ol className="flex list-inside list-decimal flex-wrap gap-x-6 gap-y-1">
            {SHEETS.map((id) => (
              <li key={id} className="font-semibold">
                <InPageLink href={`#${id}`} className={inlineLink}>
                  {t(`inside.${id}`)}
                </InPageLink>
              </li>
            ))}
          </ol>
        </nav>
        <Callout title={t("claim.title")} className="mt-6 max-w-3xl">
          <p>{t("claim.body")}</p>
          <p>
            {t.rich("claim.cbse", {
              link: (chunks) => (
                <a href={SOURCES[0].url} className={textLink}>
                  {chunks}
                </a>
              ),
            })}
          </p>
        </Callout>
      </Section>

      <Sheet id="plan" title={t("plan.title")}>
        <ReadToMe targetId="plan" group={t("inside.plan")} className="mt-4" />
        <div className="grid gap-x-10 md:grid-cols-2 print:grid-cols-2">
          <div>
            <h3 className={SUBHEAD}>{t("plan.needTitle")}</h3>
            <Bullets items={list("plan.need")} />
          </div>
          <div>
            <h3 className={SUBHEAD}>{t("plan.beforeTitle")}</h3>
            <Bullets items={list("plan.before")} />
          </div>
        </div>
        <ol className="mt-6 space-y-5 print:mt-3 print:space-y-2">
          {PARTS.map(({ part, from, to }) => (
            <li
              key={part}
              className="max-w-4xl break-inside-avoid border-t-2 border-ink pt-3 print:pt-1.5"
            >
              <h3 className="text-h4 leading-tight print:text-body">
                {t(`plan.parts.${part}.title`)}
              </h3>
              <p className="font-semibold text-ink-muted">
                {t("plan.minutes", { from, to })}
              </p>
              <p className="mt-1">{t(`plan.parts.${part}.do`)}</p>
              {part === "meet" ? (
                <Bullets items={facts.map(({ fact }) => fact)} />
              ) : null}
              <p className="mt-1">
                <strong>{t("plan.say")}:</strong> {t(`plan.parts.${part}.say`)}
              </p>
            </li>
          ))}
        </ol>
        <h3 className={SUBHEAD}>{t("plan.afterTitle")}</h3>
        <Bullets items={list("plan.after")} />
        <h3 className={SUBHEAD}>{t("plan.answersTitle")}</h3>
        <p className="mt-2 max-w-prose print:mt-0">{t("plan.answers")}</p>
      </Sheet>

      <Sheet id="sheet" title={t("sheet.title")}>
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-4 font-semibold">
          {(["name", "class"] as const).map((key) => (
            <p
              key={key}
              className="flex flex-[1_1_12rem] flex-wrap items-end gap-2"
            >
              {t(`sheet.${key}`)}
              <span aria-hidden="true" className={LINE} />
            </p>
          ))}
        </div>
        <h3 className={SUBHEAD}>{t("sheet.draw")}</h3>
        <div
          aria-hidden="true"
          className="mt-3 h-64 max-w-3xl rounded-2xl border-2 border-ink print:h-[62mm]"
        />
        <p className="mt-4 flex items-end gap-2 font-semibold">
          {t("sheet.itIs")}
          <span aria-hidden="true" className={LINE} />
        </p>
        <h3 className={SUBHEAD}>{t("sheet.ticks")}</h3>
        <ul className="mt-2 divide-y divide-border-strong">
          {list("sheet.items").map((item) => (
            <li
              key={item}
              className="flex flex-wrap items-center gap-x-6 gap-y-1 py-2"
            >
              <span className="min-w-0 flex-[1_1_14rem]">{item}</span>
              {(["safe", "notSafe"] as const).map((key) => (
                <span key={key} className="inline-flex items-center gap-2">
                  <Box />
                  {t(`sheet.${key}`)}
                </span>
              ))}
            </li>
          ))}
        </ul>
        <h3 className={SUBHEAD}>{t("sheet.words")}</h3>
        <ul className="mt-3 space-y-4 print:space-y-3">
          {list("sheet.gaps").map((gap) => (
            <li key={gap} className="wrap-anywhere">
              {gap}
            </li>
          ))}
        </ul>
        <h3 className={SUBHEAD}>{t("sheet.promise")}</h3>
        <div aria-hidden="true">
          <div className="h-10 border-b-2 border-ink" />
          <div className="h-10 border-b-2 border-ink" />
        </div>
      </Sheet>

      <Sheet id="poster" title={t("poster.title")} lead={t("poster.lead")}>
        <div className="mt-6 flex flex-wrap items-center gap-8">
          <ol className="min-w-0 flex-[1_1_16rem] space-y-3 font-display text-h2 leading-tight font-bold print:text-[34pt]">
            {list("poster.steps").map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Illustration
            id="portrait-indie-dog"
            decorative
            sizes="288px"
            className="w-56 max-w-full sm:w-72 print:grayscale"
          />
        </div>
        <p className="mt-6 font-display text-h3 leading-snug font-bold print:text-[24pt]">
          {t("poster.then")}
        </p>
        <div className="mt-6 space-y-4 border-t-4 border-ink pt-5 text-lead font-semibold print:text-[17pt]">
          <p>{t("poster.never")}</p>
          <p>{t("poster.bite")}</p>
          <p>{t("poster.call")}</p>
          <p className="flex flex-wrap items-end gap-2">
            {t("poster.school")}
            <span aria-hidden="true" className={LINE} />
          </p>
        </div>
      </Sheet>

      <Sheet id="parents" title={t("parents.title")} lead={t("parents.lead")}>
        <ReadToMe
          targetId="parents"
          group={t("inside.parents")}
          className="mt-4"
        />
        <h3 className={SUBHEAD}>{t("parents.mustTitle")}</h3>
        <TickList items={list("parents.must")} />
        <p className="mt-3 max-w-prose">{t("parents.adult")}</p>
        <h3 className={SUBHEAD}>{t("parents.maybeTitle")}</h3>
        <TickList items={list("parents.maybe")} />
        <h3 className={SUBHEAD}>{t("parents.tellTitle")}</h3>
        <Bullets
          items={list("parents.tell").map((item) =>
            item.replace("{address}", address)
          )}
        />
        <p className="mt-5 max-w-prose font-semibold">{t("parents.dont")}</p>
        <p className="mt-3 print:hidden" data-noread>
          <SiteLink
            href={`${ROUTES.help.path}#add-student`}
            className={inlineLink}
          >
            {t("parents.next")}
          </SiteLink>
        </p>
        <div className="mt-6 text-sm" data-noread>
          <h3 className="font-sans text-body font-bold">{t("sources")}</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {SOURCES.map(({ label, url }) => (
              <li key={url}>
                <a href={url} className={textLink}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </Sheet>
    </article>
  );
}
