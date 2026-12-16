import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { ButtonLink } from "@/components/site/button-link";
import { Callout } from "@/components/site/callout";
import { Chip } from "@/components/site/chip";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";
import type {
  DuplicateRegistrationEntry,
  RegistrationStatus,
} from "@/server/modules/registration";

import { CompetitionsDenied } from "../../_components/admin-states";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminCompetitions.duplicates.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type Props = { params: Promise<{ id: string }> };

export default async function Page({ params }: Props) {
  const t = await getTranslations("adminCompetitions");
  return (
    <Section hue="blue" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="blue"
        title={t("duplicates.title")}
        lead={t("duplicates.lead")}
      />
      {/* The actor is read per request, so the report streams in behind
          this boundary while the heading above is prerendered. */}
      <Suspense
        fallback={
          <p className="mt-8 text-ink-muted">{t("duplicates.loading")}</p>
        }
      >
        <DuplicateReport params={params} />
      </Suspense>
    </Section>
  );
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

function statusTone(
  status: RegistrationStatus
): "green" | "blue" | "marigold" | "neutral" {
  switch (status) {
    case "confirmed":
      return "green";
    case "enrolled":
      return "blue";
    case "pending_payment":
    case "pending_guardian":
      return "marigold";
    default:
      return "neutral";
  }
}

function routeKey(
  entry: Pick<DuplicateRegistrationEntry, "route" | "ownerKind">
): "institution" | "guardian" | "self" {
  if (entry.route === "institution") return "institution";
  return entry.ownerKind === "guardian" ? "guardian" : "self";
}

async function DuplicateReport({ params }: Props) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const { id } = await params;

  let result;
  try {
    result = await as(actor).listDuplicateRegistrations({ competitionId: id });
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") {
      return <CompetitionsDenied />;
    }
    throw error;
  }

  if (!result.ok) notFound();

  const [t, statusT, format] = await Promise.all([
    getTranslations("adminCompetitions.duplicates"),
    getTranslations("registration.status"),
    getFormatter(),
  ]);
  const { competition, groups } = result;

  return (
    <div className="mt-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-lead font-semibold text-ink wrap-anywhere">
          {t("competition", {
            code: competition.code,
            name: competition.name,
          })}
        </p>
        <ButtonLink href={APP_ROUTES.adminCompetitions} variant="quiet">
          <ArrowLeft aria-hidden="true" />
          {t("back")}
        </ButtonLink>
      </div>

      <Callout tone="info" title={t("reportOnlyTitle")}>
        <p>{t("reportOnlyBody")}</p>
      </Callout>

      {groups.length === 0 ? (
        <p className="text-ink-muted">{t("empty")}</p>
      ) : (
        <section
          aria-labelledby="duplicate-groups-heading"
          className="flex flex-col gap-4"
        >
          <SectionHeading
            id="duplicate-groups-heading"
            title={t("summary", { count: groups.length })}
          />
          <ol className="flex flex-col gap-5">
            {groups.map((group) => (
              <li key={group.groupIndex} className={CARD}>
                <h3 className="text-lead font-bold text-ink">
                  {t("groupTitle", {
                    index: group.groupIndex,
                    count: group.entries.length,
                  })}
                </h3>
                <ul className="mt-4 flex flex-col gap-3">
                  {group.entries.map((entry) => (
                    <li
                      key={entry.registrationId}
                      className="rounded-2xl border border-border bg-surface-muted p-4"
                    >
                      <p className="font-bold text-ink wrap-anywhere">
                        {entry.fullName}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Chip tone={statusTone(entry.status)}>
                          {statusT(entry.status)}
                        </Chip>
                        <Chip tone="neutral">
                          {t(`route.${routeKey(entry)}`)}
                        </Chip>
                      </div>
                      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-ink-muted">
                            {t("fields.ageGroup")}
                          </dt>
                          <dd className="font-semibold text-ink">
                            {entry.ageGroupLabel}
                          </dd>
                        </div>
                        {entry.institutionName ? (
                          <div>
                            <dt className="text-ink-muted">
                              {t("fields.school")}
                            </dt>
                            <dd className="font-semibold text-ink wrap-anywhere">
                              {entry.institutionName}
                            </dd>
                          </div>
                        ) : null}
                        {entry.institutionReference ? (
                          <div>
                            <dt className="text-ink-muted">
                              {t("fields.schoolReference")}
                            </dt>
                            <dd className="font-semibold text-ink">
                              {entry.institutionReference}
                            </dd>
                          </div>
                        ) : null}
                        {entry.registrationNumber ? (
                          <div>
                            <dt className="text-ink-muted">
                              {t("fields.registrationNumber")}
                            </dt>
                            <dd className="font-semibold text-ink">
                              {entry.registrationNumber}
                            </dd>
                          </div>
                        ) : null}
                        <div>
                          <dt className="text-ink-muted">
                            {t("fields.createdAt")}
                          </dt>
                          <dd className="font-semibold text-ink">
                            {format.dateTime(entry.createdAt, "longDateTime")}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
