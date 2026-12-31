import { Check, Mail, Minus } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { RubricCriteriaTable } from "@/components/judging/rubric-criteria-table";
import { CertificatePreview } from "@/components/showcase/certificate-preview";
import { cachedNow } from "@/components/showcase/clock";
import { JudgingPath } from "@/components/showcase/judging-path";
import { QuoteFigure } from "@/components/showcase/quote-figure";
import { StatusChip } from "@/components/showcase/status-chip";
import { ButtonLink } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { ExplainState } from "@/components/site/explain-state";
import { Eyebrow, SectionHeading } from "@/components/site/heading";
import { Photo } from "@/components/site/photo";
import { Placeholder } from "@/components/site/placeholder";
import { SampleTag } from "@/components/site/sample-tag";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { TableScroller } from "@/components/site/table-scroller";
import { TileMarker } from "@/components/site/tile";
import { feeDisplay } from "@/content/sample/selectors";
import { APP_ROUTES, individualRegisterPath } from "@/lib/app-routes";
import type { SiteArtId } from "@/lib/art";
import { ROUTES } from "@/lib/routes";
import { placeholder } from "@/lib/site";
import { cn } from "@/lib/utils";

import { CompetitionTerms } from "./competition-terms";
import { feeText } from "./fee-text";
import { StickyActionBar } from "./sticky-action-bar";
import {
  ageRange,
  type CompetitionTermsView,
  type CompetitionView,
  type Discipline,
  fileRules,
  liveRegistrationMode,
  nextKeyDate,
  paragraphs,
  type PrimaryAction,
  primaryAction,
  timeline,
} from "./model";

const HUE = ROUTES.competition.hue;
const LINK =
  "font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3";

// Mobile-only tightening for /competitions/[slug]: keeps sm+ untouched.
const COMPACT_QUOTE_MD =
  "max-sm:gap-x-3 max-sm:[&>span]:size-9 max-sm:[&>span]:pt-2 max-sm:[&>span]:text-4xl max-sm:[&_blockquote_p]:text-lead max-sm:[&_figcaption]:mt-1.5";
const MOBILE_SNAP_STRIP =
  "max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:gap-3 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-2 max-sm:[&>li]:w-[82%] max-sm:[&>li]:shrink-0 max-sm:[&>li]:snap-start max-sm:[&>li:only-child]:w-full";

// An animal waiting for what comes next. None on a cancelled competition:
// a cheerful drawing doesn't belong beside that news.
const WAIT_ART: Partial<Record<PrimaryAction, SiteArtId>> = {
  register: "wait-horizon-myna",
  opensSoon: "wait-calendar-pup",
  underway: "wait-mailbox-cat",
  results: "wait-mailbox-cat",
};

/**
 * A route's fee: the competition's own when its terms are read, else
 * the card's (a sample's amount, or a placeholder).
 */
async function Fee({
  fee,
  line,
}: {
  fee: CompetitionView["routes"][number]["fee"];
  line: CompetitionTermsView["fees"][number] | undefined;
}) {
  const t = await getTranslations("competitions.detail");
  if (line) {
    const [tFees, format] = await Promise.all([
      getTranslations("competitionTerms.fees"),
      getFormatter(),
    ]);
    return (
      <span className="font-display font-semibold text-ink">
        {feeText(line, { t: tFees, format })}
      </span>
    );
  }
  const shown = feeDisplay(fee);
  if (shown.kind === "placeholder")
    return <Placeholder fact={placeholder(shown.key)} />;
  return (
    <span className="font-display font-semibold text-ink">
      {shown.kind === "free" ? t("free") : shown.text}
    </span>
  );
}

function Paragraphs({ text, className }: { text: string; className?: string }) {
  return paragraphs(text).map((p, i) => (
    <p key={i} className={cn(i > 0 && "mt-3", className)}>
      {p}
    </p>
  ));
}

type RubricGroup = {
  disciplines: [Discipline, ...Discipline[]];
  criteria: CompetitionView["rubrics"][number]["criteria"];
};

function rubricFingerprint(
  criteria: CompetitionView["rubrics"][number]["criteria"]
): string {
  return JSON.stringify(
    criteria.map((c) => [
      c.label,
      c.description,
      c.weight,
      c.minScore,
      c.maxScore,
    ])
  );
}

/**
 * Collapses disciplines that share identical criteria (same labels,
 * descriptions, weights, score ranges and order) into a single rubric group
 * so visitors don't scroll past repeated tables.
 */
function groupRubrics(rubrics: CompetitionView["rubrics"]): RubricGroup[] {
  const byKey = new Map<string, RubricGroup>();
  const groups: RubricGroup[] = [];
  for (const r of rubrics) {
    const key = rubricFingerprint(r.criteria);
    const existing = byKey.get(key);
    if (existing) {
      existing.disciplines.push(r.discipline);
    } else {
      const group: RubricGroup = {
        disciplines: [r.discipline],
        criteria: r.criteria,
      };
      byKey.set(key, group);
      groups.push(group);
    }
  }
  return groups;
}

/**
 * A competition's page below its breadcrumb: what it is about, who can
 * enter with what, the dates in IST, the ways in, and its rules and scope.
 * The public page (/competitions/[slug]) and the admin preview render the
 * same body, so a preview shows exactly what will go live.
 */
export async function CompetitionDetail({
  competition: c,
  breadcrumb,
  titleAs: Title = "h1",
}: {
  competition: CompetitionView;
  /** Shown above the heading, e.g. the public page's breadcrumb. */
  breadcrumb?: ReactNode;
  /**
   * The competition's name heads the public page; under another page's
   * heading (the admin preview's) it's an h2, so the page keeps one h1.
   */
  titleAs?: "h1" | "h2";
}) {
  const t = await getTranslations("competitions.detail");
  const tTerms = await getTranslations("competitionTerms");
  const ts = await getTranslations("sample");
  const format = await getFormatter();
  const now = new Date(await cachedNow());
  const date = (iso: string) => format.dateTime(new Date(iso), "long");
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), "longDateTime");
  const discipline = (d: Discipline) => ts(`discipline.${d}`);

  const ages = c.ageGroups.length > 0 ? ageRange(c.ageGroups) : null;
  const isCancelled = c.status === "CANCELLED";
  const next = isCancelled ? null : nextKeyDate(c.keyDates, now);
  const steps = timeline(c.keyDates, now);
  const action = primaryAction(c.status);
  const registration = liveRegistrationMode(c);
  const liveUnderway = action === "underway" && !c.sample;
  const opens = c.keyDates.find((d) => d.kind === "registrationOpens");
  const actionLabel =
    registration === "school"
      ? t("action.register.schoolLabel")
      : liveUnderway
        ? t("action.underway.liveLabel")
        : action !== "opensSoon"
          ? t(`action.${action}.label`)
          : opens
            ? t("action.opensSoon.label", { date: date(opens.at) })
            : t("action.opensSoon.title");
  const resultsHref = `${ROUTES.competition.path.replace("[slug]", encodeURIComponent(c.slug))}/results`;
  const primaryHref =
    action === "results" && !c.sample ? resultsHref : "#take-part";
  const primaryPrefetch = action === "results" ? false : undefined;
  const route = (r: "INSTITUTION" | "INDIVIDUAL") =>
    c.routes.find((x) => x.route === r);
  const school = route("INSTITUTION");
  const self = route("INDIVIDUAL");
  const termsFee = (r: "institution" | "individual") =>
    c.terms?.fees.find((line) => line.route === r);
  const isOpen = (d: Discipline, group: string) =>
    c.categories.some((x) => x.discipline === d && x.ageGroup === group);
  const artwork = c.physicalArtwork;
  const rubricGroups = groupRubrics(c.rubrics);
  const groupRubricsByDiscipline =
    c.rubrics.length > 1 || c.disciplines.length > 1;
  const rubricHeadings = {
    label: t("judgingCriteria.label"),
    description: t("judgingCriteria.description"),
    weight: t("judgingCriteria.weight"),
    scores: t("judgingCriteria.scores"),
  };
  const rubricRows = (
    criteria: CompetitionView["rubrics"][number]["criteria"]
  ) =>
    criteria.map((criterion) => ({
      label: criterion.label,
      description: criterion.description,
      weight: t("judgingCriteria.weightValue", { weight: criterion.weight }),
      scores: t("judgingCriteria.scoreRange", {
        min: criterion.minScore,
        max: criterion.maxScore,
      }),
    }));

  return (
    <>
      <Section hue={HUE} tone="tint" className="max-sm:py-7 sm:pt-10">
        {breadcrumb}
        <div
          className={cn(
            "grid grid-cols-[minmax(0,1fr)] items-start gap-6 sm:gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14",
            breadcrumb !== undefined && "mt-4 sm:mt-8"
          )}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={c.status} />
              {c.sample ? <SampleTag /> : null}
            </div>
            <Title className="mt-3 text-(--section-heading,var(--ink)) sm:mt-4">
              {c.name}
            </Title>
            {c.theme ? (
              <p className="mt-3 max-w-prose text-body text-ink sm:mt-5 sm:text-lead">
                {c.theme}
              </p>
            ) : null}

            <div
              data-competition-hero-cta=""
              className="mt-5 flex flex-wrap gap-2.5 sm:mt-8 sm:gap-3"
            >
              <ButtonLink
                prefetch={primaryPrefetch}
                href={primaryHref}
                size="lg"
              >
                {actionLabel}
              </ButtonLink>
              {action !== "results" && action !== "cancelled" && !c.sample && (
                <ButtonLink
                  variant="secondary"
                  prefetch={false}
                  href={resultsHref}
                  size="lg"
                >
                  {t("liveResultsLink")}
                </ButtonLink>
              )}
            </div>

            <dl
              aria-label={t("facts")}
              className="mt-5 grid max-w-xl grid-cols-1 gap-x-6 gap-y-0.5 rounded-3xl bg-surface p-4 text-sm shadow-warm sm:mt-8 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-y-3 sm:p-6 sm:text-body max-sm:[&>dt:not(:first-of-type)]:mt-2"
            >
              {ages ? (
                <>
                  <dt className="font-semibold text-ink">{t("ages")}</dt>
                  <dd className="text-ink-muted">{t("ageRange", ages)}</dd>
                </>
              ) : null}
              {c.disciplines.length > 0 ? (
                <>
                  <dt className="font-semibold text-ink">{t("disciplines")}</dt>
                  <dd className="text-ink-muted">
                    {format.list(c.disciplines.map(discipline), "and")}
                  </dd>
                </>
              ) : null}
              {!isCancelled ? (
                <>
                  <dt className="font-semibold text-ink">{t("nextDate")}</dt>
                  <dd className="text-ink-muted">
                    {next
                      ? `${t(`timeline.steps.${next.kind}`)}: ${date(next.at)}`
                      : t("noNextDate")}
                  </dd>
                </>
              ) : null}
            </dl>
          </div>
          <Photo
            id={c.coverImageId}
            sizes="(min-width: 1024px) min(40vw, 512px), min(92vw, 512px)"
            preload
            frame="blue"
            frameCorner="top-right"
            className="aspect-16/10 sm:aspect-4/3"
            figureClassName="mx-auto w-full max-w-lg"
          />
        </div>
      </Section>

      {c.welfareMessage ? (
        <Section labelledBy="theme-title" hue={HUE} className="max-sm:py-7">
          <div className="grid grid-cols-1 gap-4 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-14">
            <div>
              <Eyebrow tile="pink">{t("theme.eyebrow")}</Eyebrow>
              <h2
                id="theme-title"
                className="mt-2 text-(--section-heading,var(--ink))"
              >
                {t("theme.welfare")}
              </h2>
            </div>
            <div className="max-w-prose text-body text-ink sm:text-lead">
              <Paragraphs text={c.welfareMessage} />
            </div>
          </div>
        </Section>
      ) : null}

      {c.disciplines.length > 0 && c.ageGroups.length > 0 ? (
        <Section
          labelledBy="categories-title"
          hue={HUE}
          tone="tint"
          className="max-sm:py-7"
        >
          <SectionHeading
            id="categories-title"
            title={t("categories.title")}
            lead={
              c.ageCutoffDate
                ? t("categories.lead", {
                    date: date(`${c.ageCutoffDate}T00:00:00+05:30`),
                  })
                : undefined
            }
            className="max-sm:[&>h2+p]:mt-2.5 max-sm:[&>h2+p]:text-body"
          />
          <TableScroller
            captionId="categories-caption"
            className="mt-5 sm:mt-8"
          >
            <table
              // oxlint-disable-next-line jsx-a11y/no-redundant-roles -- preserve table role in WebKit when cells stack on phones
              role="table"
              className="w-full text-left"
            >
              <caption id="categories-caption" className="sr-only">
                {t("categories.caption")}
              </caption>
              <thead className="bg-surface-muted text-sm max-sm:sr-only">
                <tr>
                  <th
                    scope="col"
                    className="sticky start-0 bg-surface-muted px-5 py-3 font-semibold"
                  >
                    {t("categories.discipline")}
                  </th>
                  {c.ageGroups.map((g) => (
                    <th
                      key={g.label}
                      scope="col"
                      className="px-5 py-3 font-semibold"
                    >
                      {g.label}
                      <span className="block font-normal text-ink-muted">
                        {t("categories.groupAges", {
                          min: g.minAge,
                          max: g.maxAge,
                        })}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {c.disciplines.map((d) => (
                  <tr
                    key={d}
                    className="border-t border-border max-sm:block max-sm:px-3.5 max-sm:py-3 max-sm:first:border-t-0"
                  >
                    <th
                      scope="row"
                      className="sticky start-0 bg-surface px-5 py-3 font-semibold max-sm:static max-sm:block max-sm:p-0 max-sm:pb-1.5 max-sm:text-base"
                    >
                      {discipline(d)}
                    </th>
                    {c.ageGroups.map((g) => (
                      <td
                        key={g.label}
                        className="px-5 py-3 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:border-t max-sm:border-border/60 max-sm:px-0 max-sm:py-1.5 max-sm:text-sm max-sm:last:pb-0"
                      >
                        <span className="min-w-0 text-sm text-ink sm:hidden">
                          {t("categories.groupLabel", {
                            label: g.label,
                            ages: t("categories.groupAges", {
                              min: g.minAge,
                              max: g.maxAge,
                            }),
                          })}
                        </span>{" "}
                        {isOpen(d, g.label) ? (
                          <span className="inline-flex shrink-0 items-center gap-1.5">
                            <Check
                              aria-hidden="true"
                              className="size-5 shrink-0 text-green-700 dark:text-green-300"
                            />
                            {t("categories.open")}
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-muted">
                            <Minus
                              aria-hidden="true"
                              className="size-5 shrink-0"
                            />
                            {t("categories.closed")}
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroller>
          {c.eligibility ? (
            <div className="mt-5 rounded-3xl border-2 border-border bg-surface p-4 shadow-warm sm:mt-8 sm:p-6">
              <h3 id="eligibility-title" className="text-h4">
                {t("eligibility.title")}
              </h3>
              <div className="mt-2 max-w-prose text-sm text-ink-muted sm:mt-3 sm:text-body">
                <Paragraphs text={c.eligibility} />
              </div>
            </div>
          ) : null}
        </Section>
      ) : c.eligibility ? (
        <Section
          labelledBy="eligibility-title"
          hue={HUE}
          tone="tint"
          className="max-sm:py-7"
        >
          <SectionHeading
            id="eligibility-title"
            title={t("eligibility.title")}
          />
          <div className="mt-3 max-w-prose text-sm text-ink-muted sm:mt-4 sm:text-body">
            <Paragraphs text={c.eligibility} />
          </div>
        </Section>
      ) : null}

      {steps.length > 0 ? (
        <Section labelledBy="dates-title" hue={HUE} className="max-sm:py-7">
          <SectionHeading
            id="dates-title"
            title={t("timeline.title")}
            lead={t("timeline.lead")}
            className="max-sm:[&>h2+p]:mt-2 max-sm:[&>h2+p]:text-body"
          />
          <ol className="mt-5 grid grid-cols-1 gap-2.5 sm:mt-8 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {steps.map((s, i) => {
              const muted = isCancelled || s.past;
              return (
                <li
                  key={s.kind}
                  className={cn(
                    "flex gap-3 rounded-3xl border-2 p-3.5 sm:gap-4 sm:p-5",
                    muted
                      ? "border-border bg-surface-muted"
                      : "border-border-strong bg-surface shadow-warm"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid size-8 shrink-0 place-items-center rounded-[22%] font-display text-body font-bold sm:size-10 sm:text-lead",
                      muted
                        ? "bg-surface text-ink-muted"
                        : "bg-pink-700 text-white dark:bg-pink-300 dark:text-neutral-950"
                    )}
                  >
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink sm:text-body">
                      {t(`timeline.steps.${s.kind}`)}
                    </p>
                    <p className="mt-0.5 font-display text-body text-ink sm:mt-1 sm:text-lead">
                      <time dateTime={s.at}>{dateTime(s.at)}</time>
                    </p>
                    {s.past && !isCancelled ? (
                      <p className="mt-1 flex items-center gap-1 text-sm text-ink-muted">
                        <Check aria-hidden="true" className="size-4" />
                        {t("timeline.done")}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </Section>
      ) : null}

      <Section
        id="take-part"
        labelledBy="routes-title"
        hue={HUE}
        tone="tint"
        className="scroll-mt-20 max-sm:py-7"
      >
        <SectionHeading
          id="routes-title"
          title={c.routes.length > 1 ? t("routes.title") : t("routes.titleOne")}
        />
        <div className="mt-5 grid grid-cols-1 gap-3.5 sm:mt-8 sm:gap-5 md:grid-cols-2">
          {school ? (
            <article className="rounded-3xl border-2 border-green-700 bg-surface p-4 shadow-warm sm:p-6 dark:border-green-400">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-h4 leading-tight">
                  {t("routes.school.title")}
                </h3>
                {self ? (
                  <Chip tone="green">{t("routes.recommended")}</Chip>
                ) : null}
              </div>
              <p className="mt-2 font-semibold text-ink sm:mt-3">
                {t("routes.school.line")}
              </p>
              <p className="mt-1.5 text-sm text-ink-muted sm:mt-2 sm:text-body">
                {t("routes.school.body")}
              </p>
              <p className="mt-3 flex flex-wrap items-center gap-2 text-sm sm:mt-4">
                <span className="font-semibold">{t("routes.fee")}</span>
                <Fee fee={school.fee} line={termsFee("institution")} />
              </p>
              {registration ? (
                <ButtonLink
                  href={APP_ROUTES.institutionRegister}
                  variant="secondary"
                  className="mt-4 sm:mt-5"
                >
                  {t("routes.school.register")}
                </ButtonLink>
              ) : null}
            </article>
          ) : null}
          {self ? (
            <article className="rounded-3xl border-2 border-border-strong bg-surface p-4 shadow-warm sm:p-6">
              <h3 className="text-h4 leading-tight">
                {t("routes.self.title")}
              </h3>
              <p className="mt-2 font-semibold text-ink sm:mt-3">
                {t("routes.self.line")}
              </p>
              <p className="mt-1.5 text-sm text-ink-muted sm:mt-2 sm:text-body">
                {t("routes.self.body")}
              </p>
              <p className="mt-3 flex flex-wrap items-center gap-2 text-sm sm:mt-4">
                <span className="font-semibold">{t("routes.fee")}</span>
                <Fee fee={self.fee} line={termsFee("individual")} />
              </p>
              {registration ? (
                <ButtonLink
                  href={individualRegisterPath(c.slug)}
                  variant="secondary"
                  data-guide="participant.register"
                  className="mt-4 sm:mt-5"
                >
                  {t("routes.self.register")}
                </ButtonLink>
              ) : null}
            </article>
          ) : null}
        </div>
        <ExplainState
          title={
            registration
              ? t("action.register.liveTitle")
              : t(`action.${action}.title`)
          }
          back={{
            href:
              action === "cancelled"
                ? ROUTES.refunds.path
                : liveUnderway
                  ? APP_ROUTES.dashboard
                  : ROUTES.contact.path,
            label:
              action === "cancelled"
                ? t("consent.refunds")
                : liveUnderway
                  ? t("action.underway.dashboard")
                  : t("action.contact"),
          }}
          art={WAIT_ART[action]}
          className="mt-5 max-sm:p-4 sm:mt-8"
        >
          <p>
            {registration
              ? t(`action.register.liveBody.${registration}`)
              : liveUnderway
                ? t("action.underway.liveBody")
                : t(`action.${action}.body`)}
          </p>
        </ExplainState>
        {c.terms ? (
          <CompetitionTerms
            terms={c.terms}
            headingLevel="h3"
            className="mt-5 sm:mt-8"
          />
        ) : null}
      </Section>

      <Section hue={HUE} className="max-sm:py-7">
        <JudgingPath showDefaultRubric={c.rubrics.length === 0} />
        {c.rubrics.length > 0 ? (
          <section
            aria-labelledby="judging-criteria-title"
            className="mt-6 rounded-3xl border-2 border-border bg-surface p-4 shadow-warm sm:mt-10 sm:p-8"
          >
            <h3
              id="judging-criteria-title"
              className="flex items-center gap-2.5 font-display text-h4 leading-tight"
            >
              <TileMarker hue="pink" />
              {t("judgingCriteria.title")}
            </h3>
            <p className="mt-1.5 max-w-prose text-sm text-ink-muted sm:mt-2 sm:text-body">
              {t("judgingCriteria.lead")}
            </p>
            {groupRubricsByDiscipline ? (
              <div className="mt-4 flex flex-col gap-4 sm:mt-6 sm:gap-6">
                {rubricGroups.map((group) => {
                  const groupKey = group.disciplines.join("-");
                  const names =
                    group.disciplines.length === 1
                      ? discipline(group.disciplines[0])
                      : format.list(group.disciplines.map(discipline), "and");
                  const heading =
                    group.disciplines.length === 1
                      ? names
                      : t("judgingCriteria.sharedHeading", {
                          disciplines: names,
                        });
                  const headingId = `judging-criteria-${groupKey}`;
                  return (
                    <article
                      key={groupKey}
                      aria-labelledby={headingId}
                      className="flex flex-col gap-3"
                    >
                      <h4
                        id={headingId}
                        className="font-display text-lead font-semibold text-ink"
                      >
                        {heading}
                      </h4>
                      <RubricCriteriaTable
                        id={`judging-criteria-table-${groupKey}`}
                        caption={t("judgingCriteria.caption", {
                          discipline: names,
                        })}
                        headings={rubricHeadings}
                        rows={rubricRows(group.criteria)}
                      />
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 sm:mt-6">
                {rubricGroups.map((group) => {
                  const groupKey = group.disciplines.join("-");
                  return (
                    <RubricCriteriaTable
                      key={groupKey}
                      id={`judging-criteria-table-${groupKey}`}
                      caption={t("judgingCriteria.caption", {
                        discipline: discipline(group.disciplines[0]),
                      })}
                      headings={rubricHeadings}
                      rows={rubricRows(group.criteria)}
                    />
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
        <QuoteFigure
          id="Q19"
          hue="green"
          size="md"
          className={cn("mt-7 sm:mt-14", COMPACT_QUOTE_MD)}
        />
      </Section>

      <Section hue={HUE} tone="tint" className="max-sm:py-7">
        <CertificatePreview />
        <div className="mx-auto mt-7 grid max-w-5xl grid-cols-1 gap-5 sm:mt-12 sm:gap-8 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div>
            <h3 id="recognition-title" className="text-h3">
              {t("recognition.title")}
            </h3>
            <ul className="mt-3 grid gap-2 text-sm sm:mt-5 sm:gap-3 sm:text-body">
              {(
                [
                  "participation",
                  "merit",
                  "finalist",
                  "winner",
                  "featured",
                ] as const
              ).map((k, i) => (
                <li key={k} className="flex items-start gap-3">
                  <TileMarker
                    hue={
                      (["green", "blue", "pink", "yellow", "teal"] as const)[i]
                    }
                    className="mt-1"
                  />
                  <span>{t(`recognition.items.${k}`)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-3xl border-2 border-dashed border-border-strong bg-surface p-4 sm:p-6">
            <h3 className="text-h4">{t("recognition.prizes")}</h3>
            <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
              {c.terms ? tTerms("prizesAbove") : t("recognition.prizesBody")}
            </p>
          </div>
        </div>
      </Section>

      {c.disciplines.length > 0 ? (
        <Section labelledBy="files-title" hue={HUE} className="max-sm:py-7">
          <SectionHeading id="files-title" title={t("files.title")} />
          <ul
            aria-labelledby="files-title"
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable snap strip on phones (WCAG 2.1.1)
            tabIndex={0}
            className={cn(
              "mt-5 sm:mt-8 sm:grid sm:grid-cols-2 sm:gap-4 lg:grid-cols-3",
              MOBILE_SNAP_STRIP
            )}
          >
            {fileRules(c.disciplines).map((r) => (
              <li
                key={r.discipline}
                className="rounded-3xl border-2 border-border bg-surface p-4 sm:p-5"
              >
                <h3 className="font-sans text-lead font-bold">
                  {discipline(r.discipline)}
                </h3>
                <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs sm:mt-3 sm:gap-x-4 sm:gap-y-1.5 sm:text-sm">
                  <dt className="font-semibold">{t("files.types")}</dt>
                  <dd className="text-ink-muted">
                    {t(`files.typeNames.${r.types}`)}
                  </dd>
                  <dt className="font-semibold">{t("files.count")}</dt>
                  <dd className="text-ink-muted">
                    {t(`files.countNames.${r.files}`)}
                  </dd>
                  <dt className="font-semibold">{t("files.max")}</dt>
                  <dd className="text-ink-muted">
                    {t("files.maxValue", { mb: r.maxMb })}
                  </dd>
                  {r.minPx === undefined ? null : (
                    <>
                      <dt className="font-semibold">{t("files.min")}</dt>
                      <dd className="text-ink-muted">
                        {r.types === "video"
                          ? t("files.minVideo", { px: r.minPx })
                          : t("files.minValue", {
                              px: format.number(r.minPx),
                            })}
                      </dd>
                    </>
                  )}
                  {r.maxWords === undefined ? null : (
                    <>
                      <dt className="font-semibold">{t("files.length")}</dt>
                      <dd className="text-ink-muted">
                        {t("files.lengthValue", {
                          words: format.number(r.maxWords),
                        })}
                      </dd>
                    </>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section labelledBy="rules-title" hue={HUE} className="max-sm:py-7">
        <div className="grid grid-cols-1 gap-6 sm:gap-10 lg:grid-cols-2">
          <div>
            <h2 id="rules-title" className="text-h3">
              {t("rules.title")}
            </h2>
            {c.rules ? (
              <div className="mt-2.5 max-w-prose text-sm sm:mt-4 sm:text-body">
                <Paragraphs text={c.rules} />
              </div>
            ) : null}
            {c.permittedMaterials || c.duration ? (
              <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:mt-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-y-1.5 sm:text-body">
                {c.permittedMaterials ? (
                  <>
                    <dt className="font-semibold">{t("rules.materials")}</dt>
                    <dd className="text-ink-muted">
                      <Paragraphs text={c.permittedMaterials} />
                    </dd>
                  </>
                ) : null}
                {c.duration ? (
                  <>
                    <dt className="font-semibold">{t("rules.duration")}</dt>
                    <dd className="text-ink-muted">{c.duration}</dd>
                  </>
                ) : null}
              </dl>
            ) : null}
            <h3 className="mt-5 text-h4 sm:mt-8">{t("rules.always")}</h3>
            <ol className="mt-3 grid gap-2 text-sm sm:mt-4 sm:gap-3 sm:text-body">
              {(["own", "once", "animals", "consent", "theme"] as const).map(
                (k, i) => (
                  <li key={k} className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="grid size-7 shrink-0 place-items-center rounded-[22%] bg-section-pink font-display text-sm font-bold text-section-pink-heading sm:size-8 sm:text-body"
                    >
                      {i + 1}
                    </span>
                    <span className="pt-0.5">{t(`rules.items.${k}`)}</span>
                  </li>
                )
              )}
            </ol>
          </div>
          <div className="grid content-start gap-5 sm:gap-8">
            <div>
              <h2 className="text-h3">{t("entries.title")}</h2>
              <p className="mt-2 text-sm sm:mt-3 sm:text-body">
                {school && c.digitalScope === "shortlist_only"
                  ? t("entries.shortlist")
                  : t("entries.all")}
              </p>
              {school ? (
                <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
                  {t("entries.schools", {
                    count: c.shortlistPerCategory,
                    positions: c.schoolPositions,
                  })}
                </p>
              ) : null}
            </div>
            <div>
              <h2 className="text-h3">{t("physical.title")}</h2>
              <p className="mt-2 text-sm sm:mt-3 sm:text-body">
                {artwork.kind === "top_n"
                  ? t("physical.topN", { count: artwork.count })
                  : artwork.kind === "all_shortlisted"
                    ? t("physical.allShortlisted")
                    : t("physical.notRequired")}
              </p>
              {artwork.kind === "not_required" ? null : (
                <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
                  {t("physical.who")}
                </p>
              )}
            </div>
            <div>
              <h2 className="text-h3">{t("display.title")}</h2>
              <p className="mt-2 text-sm sm:mt-3 sm:text-body">
                {c.publicDisplay ? t("display.body") : t("display.notShown")}
              </p>
              <p className="mt-2 text-sm font-semibold sm:mt-3 sm:text-body">
                {c.auctionPermitted
                  ? t("display.auction")
                  : t("display.noAuction")}
              </p>
            </div>
          </div>
        </div>
      </Section>

      <Section
        labelledBy="consent-title"
        hue={HUE}
        tone="tint"
        className="max-sm:py-7"
      >
        <div className="grid grid-cols-1 gap-6 sm:gap-10 md:grid-cols-2">
          <div>
            <h2 id="consent-title" className="text-h3">
              {t("consent.title")}
            </h2>
            <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
              {t("consent.body")}
            </p>
            <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-0.5 sm:mt-4 sm:grid sm:gap-1">
              {(
                [
                  ["terms", ROUTES.terms.path],
                  ["privacy", ROUTES.privacy.path],
                  ["childProtection", ROUTES.childProtection.path],
                  ["pricing", ROUTES.pricing.path],
                  ["refunds", ROUTES.refunds.path],
                ] as const
              ).map(([k, href]) => (
                <li key={k}>
                  <SiteLink
                    href={href}
                    className={cn(LINK, "inline-flex min-h-11 items-center")}
                  >
                    {t(`consent.${k}`)}
                  </SiteLink>
                </li>
              ))}
            </ul>
          </div>
          <div className="self-start rounded-3xl bg-surface p-4 shadow-warm sm:p-6">
            <h2 className="text-h3">{t("help.title")}</h2>
            <p className="mt-2 text-sm text-ink-muted sm:mt-3 sm:text-body">
              {t("help.body")}
            </p>
            <ButtonLink
              href={ROUTES.contact.path}
              variant="secondary"
              className="mt-4 sm:mt-5"
            >
              <Mail aria-hidden="true" />
              {t("help.link")}
            </ButtonLink>
          </div>
        </div>
      </Section>
      {!isCancelled ? (
        <StickyActionBar
          href={primaryHref}
          label={actionLabel}
          prefetch={primaryPrefetch}
        />
      ) : null}
    </>
  );
}
