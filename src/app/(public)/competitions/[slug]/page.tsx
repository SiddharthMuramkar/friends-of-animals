import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CompetitionDetail } from "@/components/competitions/competition-detail";
import type { CompetitionView } from "@/components/competitions/model";
import { JsonLd } from "@/components/site/json-ld";
import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { Section } from "@/components/site/section";
import { siteUrl } from "@/env";
import { ROUTES, slugHref } from "@/lib/routes";
import { breadcrumbJsonLd, pageMetadata } from "@/lib/seo";
import { SITE } from "@/lib/site";

import { publishedCompetition } from "../_lib/public-reads";
import { competitionParams } from "../_lib/view";

// Published competitions live in the database, which the build can't
// reach, so the build prerenders only this route's App Shell (and the
// placeholder). A competition's first visit gets the shell while its page
// renders; later visits get the cached page, which a publish or an edit
// refreshes through the competition's cache tags. src/proxy.ts answers
// unpublished slugs with a 404 before any of this runs.

export function generateStaticParams() {
  return competitionParams();
}

export async function generateMetadata({
  params,
}: PageProps<"/competitions/[slug]">): Promise<Metadata> {
  const c = await publishedCompetition((await params).slug);
  if (!c) return {};
  return pageMetadata({
    title: c.name,
    description: c.theme,
    path: slugHref("competition", c.slug),
  });
}

async function Breadcrumb({ name, slug }: { name: string; slug: string }) {
  const t = await getTranslations("competitions");
  return (
    <Breadcrumbs
      label={t("detail.breadcrumb")}
      ancestors={[{ href: ROUTES.competitions.path, label: t("meta.title") }]}
      current={{ href: slugHref("competition", slug), label: name }}
    />
  );
}

async function StructuredData({ c }: { c: CompetitionView }) {
  const t = await getTranslations("competitions.meta");
  const base = siteUrl();
  const path = slugHref("competition", c.slug);
  const at = (kind: CompetitionView["keyDates"][number]["kind"]) =>
    c.keyDates.find((d) => d.kind === kind)?.at;
  return (
    <JsonLd
      data={[
        {
          "@context": "https://schema.org",
          "@type": "Event",
          name: c.name,
          description: c.theme,
          startDate: at("registrationOpens"),
          endDate: at("entriesClose"),
          eventStatus:
            c.status === "CANCELLED"
              ? "https://schema.org/EventCancelled"
              : "https://schema.org/EventScheduled",
          // Entries are uploaded: online only, until a real Place is listed.
          eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
          location: {
            "@type": "VirtualLocation",
            url: new URL(path, base).href,
          },
          organizer: {
            "@type": "NGO",
            name: SITE.name,
            url: new URL("/", base).href,
          },
        },
        breadcrumbJsonLd(base, [
          { name: t("title"), path: ROUTES.competitions.path },
          { name: c.name, path },
        ]),
      ]}
    />
  );
}

/** The page for the requested slug; params resolve inside the boundary. */
async function Competition({ params }: PageProps<"/competitions/[slug]">) {
  const c = await publishedCompetition((await params).slug);
  if (!c) notFound();
  return (
    <>
      <StructuredData c={c} />
      <CompetitionDetail
        competition={c}
        breadcrumb={<Breadcrumb name={c.name} slug={c.slug} />}
      />
    </>
  );
}

export default function Page(props: PageProps<"/competitions/[slug]">) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <Competition {...props} />
    </Suspense>
  );
}

/** The App Shell's stand-in for the page while it renders. */
async function DetailFallback() {
  const t = await getTranslations("competitions");
  const hue = ROUTES.competition.hue;
  return (
    <>
      <Section hue={hue} tone="tint" className="max-sm:py-7 sm:pt-10">
        <Breadcrumbs
          label={t("detail.breadcrumb")}
          ancestors={[
            { href: ROUTES.competitions.path, label: t("meta.title") },
          ]}
        />
        <output className="mt-4 block sm:mt-8">
          <span className="sr-only">{t("detail.loading")}</span>
          <span
            aria-hidden="true"
            className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 sm:gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14"
          >
            <span className="block">
              <span className="block h-8 w-32 max-w-full rounded-full bg-surface-muted" />
              <span className="mt-3 block h-14 max-w-xl rounded-2xl bg-surface-muted sm:mt-4" />
              <span className="mt-3 block h-16 max-w-prose rounded-2xl bg-surface-muted sm:mt-5" />
              <span className="mt-5 flex flex-wrap gap-2.5 sm:mt-8 sm:gap-3">
                <span className="block h-12 w-44 max-w-full rounded-full bg-surface-muted" />
                <span className="block h-12 w-36 max-w-full rounded-full bg-surface-muted" />
              </span>
              <span className="mt-5 block h-36 max-w-xl rounded-3xl bg-surface shadow-warm sm:mt-8" />
            </span>
            <span className="mx-auto block aspect-16/10 w-full max-w-lg rounded-3xl bg-surface-muted sm:aspect-4/3" />
          </span>
        </output>
      </Section>
      <Section hue={hue} className="min-h-svh">
        <span
          aria-hidden="true"
          className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-2 lg:gap-14"
        >
          <span className="block h-56 rounded-3xl bg-surface-muted" />
          <span className="block h-56 rounded-3xl bg-surface-muted" />
        </span>
      </Section>
    </>
  );
}
