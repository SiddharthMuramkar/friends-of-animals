import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { SchoolWaiting } from "@/components/institutions/school-waiting";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { APP_ROUTES, institutionRegistrationPath } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";
import type { CertificateRenderStatus } from "@/server/modules/certificates/domain/status";

import { actingInstitutions } from "../competitions/_lib/register-state";

// Render the document on each request so its scripts carry the CSP nonce.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("certificates.institution.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Page({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();
  return (
    <Section hue="blue" tone="tint" width="wide" className="pt-10 sm:pt-14">
      <Header />
      <Suspense fallback={<Loading />}>
        <InstitutionCertificates searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

async function Header() {
  const t = await getTranslations("certificates.institution");
  return (
    <PageHeader
      eyebrow={t("eyebrow")}
      tile="blue"
      title={t("title")}
      lead={t("lead")}
    />
  );
}

async function Loading() {
  const t = await getTranslations("certificates.institution");
  return <p className="mt-8 text-ink-muted">{t("loading")}</p>;
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

const RENDER_STATUS_TONE = {
  rendered: "green",
  pending: "blue",
  failed: "neutral",
} as const satisfies Record<
  CertificateRenderStatus,
  "green" | "blue" | "neutral"
>;

type AwardBand =
  | "first"
  | "second"
  | "third"
  | "gold"
  | "silver"
  | "bronze"
  | "grade_a"
  | "grade_b";

const AWARD_BANDS: ReadonlySet<string> = new Set<AwardBand>([
  "first",
  "second",
  "third",
  "gold",
  "silver",
  "bronze",
  "grade_a",
  "grade_b",
]);

function isAwardBand(value: string): value is AwardBand {
  return AWARD_BANDS.has(value);
}

const param = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

async function InstitutionCertificates({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);

  const [t, certsT, format, access, query] = await Promise.all([
    getTranslations("certificates.institution"),
    getTranslations("certificates"),
    getFormatter(),
    as(actor).myAccess(),
    searchParams,
  ]);

  const acting = actingInstitutions(access.grants);
  if (acting.length === 0) {
    return (
      <SchoolWaiting>
        <ExplainState
          className="mt-8"
          title={t("noInstitution.title")}
          back={{ href: APP_ROUTES.dashboard, label: t("noInstitution.back") }}
        >
          <p>{t("noInstitution.body")}</p>
        </ExplainState>
      </SchoolWaiting>
    );
  }

  const requested = param(query.institution);
  const selectedInstitutionId =
    requested !== undefined && acting.includes(requested)
      ? requested
      : undefined;

  let rows;
  try {
    rows = await as(actor).listInstitutionCertificates(
      selectedInstitutionId ? { institutionId: selectedInstitutionId } : {}
    );
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") {
      return (
        <ExplainState
          className="mt-8"
          title={t("notVerified.title")}
          back={{
            href: APP_ROUTES.myInstitution,
            label: t("notVerified.back"),
          }}
        >
          <p>{t("notVerified.body")}</p>
        </ExplainState>
      );
    }
    throw error;
  }

  if (rows.length === 0) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4">
        <p className="text-ink-muted">{t("empty")}</p>
        <ButtonLink
          href={APP_ROUTES.institutionCompetitions}
          variant="secondary"
        >
          {t("emptyAction")}
        </ButtonLink>
      </div>
    );
  }

  const groups = Array.from(
    Map.groupBy(rows, (row) => row.institutionRegistrationId)
  );

  return (
    <div className="mt-8 flex flex-col gap-10">
      {groups.map(([groupId, certs]) => {
        const first = certs[0]!;
        const readyCount = certs.filter((c) => c.downloadable).length;
        const headingId = `registration-${groupId}`;
        return (
          <section
            key={groupId}
            aria-labelledby={headingId}
            className="flex flex-col gap-5"
          >
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <SectionHeading
                  id={headingId}
                  title={certsT("competitionWithCode", {
                    name: first.competitionName,
                    code: first.competitionCode,
                  })}
                />
                <p className="mt-1 font-semibold text-ink wrap-anywhere">
                  {first.institutionName}
                </p>
                <p className="mt-1 font-mono text-sm text-ink-muted">
                  {t("reference", { reference: first.registrationRef })}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {t("readyCount", { ready: readyCount, total: certs.length })}
                </p>
              </div>
              <ButtonLink
                href={institutionRegistrationPath(
                  first.registrationRef,
                  first.institutionId
                )}
                variant="secondary"
              >
                {t("bulkZipLink")}
              </ButtonLink>
            </div>

            <ul className="grid gap-4 sm:grid-cols-2">
              {certs.map((cert) => {
                const awardText = cert.awardLabel
                  ? isAwardBand(cert.awardLabel)
                    ? certsT(`bands.${cert.awardLabel}`)
                    : cert.awardLabel.replaceAll("_", " ")
                  : cert.awardPosition != null
                    ? certsT("position", { position: cert.awardPosition })
                    : null;
                return (
                  <li key={cert.id} className={`${CARD} flex flex-col gap-3`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <h3 className="text-h3 wrap-anywhere">
                        {cert.studentName}
                      </h3>
                      <Chip tone={RENDER_STATUS_TONE[cert.renderStatus]}>
                        {certsT(`renderStatus.${cert.renderStatus}`)}
                      </Chip>
                    </div>
                    <p className="text-ink">
                      {certsT(`type.${cert.type}`)}
                      {awardText ? ` · ${awardText}` : ""}
                    </p>
                    <p className="font-mono text-sm font-semibold text-ink wrap-anywhere">
                      {cert.number}
                    </p>
                    <p className="text-sm text-ink-muted">
                      {format.dateTime(cert.issuedAt, "longDateTime")}
                    </p>
                    {cert.downloadable ? (
                      <div className="mt-auto pt-2">
                        <a
                          href={`/api/certificates/${cert.id}/pdf`}
                          className={buttonStyles({ variant: "primary" })}
                        >
                          <span aria-hidden="true">{certsT("download")}</span>
                          <span className="sr-only">
                            {t("downloadFor", {
                              student: cert.studentName,
                              number: cert.number,
                            })}
                          </span>
                        </a>
                      </div>
                    ) : (
                      <p className="mt-auto pt-2 text-sm text-ink-muted">
                        {cert.renderStatus === "failed"
                          ? t("failedHint")
                          : t("pendingHint")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
