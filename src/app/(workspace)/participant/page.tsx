import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import {
  entryDetailPath,
  guardianChildConsentsPath,
  MY_CERTIFICATES,
  myRegistrationReceiptPath,
  newEntryPath,
  PARTICIPANT_ENTRIES,
  payMyRegistrationPath,
} from "@/lib/app-routes";
import { ROUTES, slugHref } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import type { MyRegistration } from "@/server/modules/participants";
import { formatPaise } from "@/server/modules/payments/domain/money-format";
import type { RegistrationStatus } from "@/server/modules/registration";
import type { MyResult } from "@/server/modules/results";

// The participant dashboard: the member's own registrations
// and, for a guardian, their children's, and where each stands: waiting
// for a guardian to confirm, waiting for payment (with the button for
// whoever pays), or confirmed. A confirmed registration links to its entry
// or to the form for submitting one, and published results and issued
// certificates show alongside them.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("participant.dashboard.meta");
  return { title: t("title"), robots: { index: false, follow: false } };
}

const HUE = "green";

const STATUS_TONE = {
  enrolled: "green",
  confirmed: "blue",
  withdrawn: "neutral",
  pending_payment: "marigold",
  refunded: "neutral",
  pending_guardian: "marigold",
  cancelled: "neutral",
} as const satisfies Record<RegistrationStatus, string>;

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

export default async function Page() {
  const t = await getTranslations("participant.dashboard");
  return (
    <Section hue={HUE} tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile={HUE}
        title={t("title")}
        lead={t("lead")}
      />
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Registrations />
      </Suspense>
    </Section>
  );
}

async function Registrations() {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const app = as(actor);
  const [mine, entries, results, t, te] = await Promise.all([
    app.listMyRegistrations(),
    app.listMyEntries(),
    app.listMyResults(),
    getTranslations("participant.dashboard"),
    getTranslations("entries"),
  ]);
  if (mine.length === 0 && results.length === 0) {
    return (
      <div className={`${CARD} mt-8`}>
        <p className="text-ink">{t("empty")}</p>
        <div className="mt-4">
          <ButtonLink href={ROUTES.competitions.path}>
            {t("findCompetition")}
          </ButtonLink>
        </div>
      </div>
    );
  }
  const own = mine.find((registration) => registration.whose === "mine");
  const entriesByRegistration = new Map(
    entries.map(({ registrationId, code }) => [registrationId, code])
  );
  return (
    <>
      <div className="mt-6 flex flex-wrap gap-3">
        <ButtonLink href={PARTICIPANT_ENTRIES} variant="secondary">
          {te("seeEntries")}
        </ButtonLink>
        <ButtonLink href={MY_CERTIFICATES} variant="secondary">
          {t("seeCertificates")}
        </ButtonLink>
      </div>
      {own ? (
        <p className="mt-8 text-lead font-semibold text-ink">
          {t("participantId", { code: own.participantCode })}
        </p>
      ) : null}
      {mine.length > 0 ? (
        <ul
          className={
            own ? "mt-6 flex flex-col gap-4" : "mt-8 flex flex-col gap-4"
          }
        >
          {mine.map((registration) => (
            <li key={registration.registrationId}>
              <RegistrationCard
                registration={registration}
                entryCode={entriesByRegistration.get(
                  registration.registrationId
                )}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <ResultsSection results={results} />
    </>
  );
}

async function ResultsSection({ results }: { results: MyResult[] }) {
  const [t, tr, tc, format] = await Promise.all([
    getTranslations("participant.dashboard"),
    getTranslations("results"),
    getTranslations("certificates"),
    getFormatter(),
  ]);
  return (
    <section aria-labelledby="participant-results" className="mt-10">
      <SectionHeading id="participant-results" title={t("results.heading")} />
      {results.length === 0 ? (
        <p className="mt-4 text-ink-muted">{t("results.empty")}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {results.map((result) => {
            const headingId = `result-${result.entryId}`;
            const outcomeLabel = result.awardBand
              ? tr(`bands.${result.awardBand}`)
              : result.outcome !== "none"
                ? tr(`outcomes.${result.outcome}`)
                : t("results.participated");
            return (
              <li key={result.entryId}>
                <article aria-labelledby={headingId} className={CARD}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 id={headingId} className="text-h4 leading-tight">
                      <SiteLink
                        href={slugHref("competition", result.competition.slug)}
                        className="text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3"
                      >
                        {result.competition.name}
                      </SiteLink>
                    </h3>
                    <Chip
                      tone={result.outcome === "none" ? "neutral" : "green"}
                    >
                      {outcomeLabel}
                    </Chip>
                  </div>
                  {result.whose === "child" ? (
                    <p className="mt-3 font-semibold text-ink">
                      {t("forChild", { name: result.participantName })}
                    </p>
                  ) : null}
                  <p className="mt-2 text-ink">
                    {result.entryTitle}{" "}
                    <span className="text-sm font-semibold text-ink-muted">
                      ({result.entryCode})
                    </span>
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {t("results.publishedOn", {
                      date: format.dateTime(result.publishedAt, {
                        dateStyle: "long",
                        timeZone: "Asia/Kolkata",
                      }),
                    })}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <ButtonLink
                      href={slugHref(
                        "competitionResults",
                        result.competition.slug
                      )}
                      variant="secondary"
                    >
                      {t("results.viewPublicResults")}
                    </ButtonLink>
                    {result.certificates.map((cert) =>
                      cert.downloadable ? (
                        <a
                          key={cert.id}
                          href={`/api/certificates/${cert.id}/pdf`}
                          className={buttonStyles({ variant: "primary" })}
                        >
                          {t("results.downloadCertificate", {
                            type: tc(`type.${cert.type}`),
                          })}
                        </a>
                      ) : (
                        <ButtonLink
                          key={cert.id}
                          href={MY_CERTIFICATES}
                          variant="secondary"
                        >
                          {t("results.viewCertificate", {
                            type: tc(`type.${cert.type}`),
                          })}
                        </ButtonLink>
                      )
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

async function RegistrationCard({
  registration,
  entryCode,
}: {
  registration: MyRegistration;
  entryCode: string | undefined;
}) {
  const [t, te, status, format] = await Promise.all([
    getTranslations("participant.dashboard"),
    getTranslations("entries"),
    getTranslations("registration.status"),
    getFormatter(),
  ]);
  const { competition, amountDue } = registration;
  const label =
    registration.heldFor === "unavailable"
      ? t("unavailableStatus")
      : registration.heldFor === "consent"
        ? t("heldForConsentStatus")
        : null;
  const statusLabel =
    registration.status === "pending_guardian" && amountDue
      ? "pending_payment"
      : registration.status;
  const headingId = `registration-${registration.registrationId}`;
  return (
    <article aria-labelledby={headingId} className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId} className="text-h4 leading-tight">
          <SiteLink
            href={slugHref("competition", competition.slug)}
            className="text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3"
          >
            {competition.name}
          </SiteLink>
        </h2>
        <Chip tone={STATUS_TONE[statusLabel]}>
          {label ?? status(statusLabel)}
        </Chip>
      </div>
      {registration.whose === "child" ? (
        <p className="mt-3 font-semibold text-ink">
          {t("forChild", { name: registration.participantName })}
          <span className="block text-sm font-normal text-ink-muted">
            {t("childParticipantId", {
              name: registration.participantName,
              code: registration.participantCode,
            })}
          </span>
        </p>
      ) : null}
      {registration.heldFor === "guardian" ? (
        <p className="mt-3 text-ink">{t("held")}</p>
      ) : null}
      {registration.heldFor === "consent" ? (
        <p className="mt-3 text-ink">{t("heldForConsent")}</p>
      ) : null}
      {registration.heldFor === null &&
      registration.status === "pending_payment" &&
      !amountDue ? (
        <p className="mt-3 text-ink">{t("guardianPays")}</p>
      ) : null}
      {registration.registrationNumber ? (
        <p className="mt-3 font-semibold text-ink">
          {t("registrationNumber", { number: registration.registrationNumber })}
        </p>
      ) : null}
      <p className="mt-2 text-sm text-ink-muted">
        {t("registeredOn", {
          date: format.dateTime(registration.createdAt, {
            dateStyle: "long",
            timeZone: "Asia/Kolkata",
          }),
        })}
      </p>
      {amountDue ? (
        <div className="mt-4">
          {/* A full load: the pay page's CSP and headers come with its
              document. */}
          <a
            href={payMyRegistrationPath(registration.registrationId)}
            className={buttonStyles({ variant: "primary" })}
          >
            {amountDue.amountMinor === 0n
              ? t("confirmFree", { competition: competition.name })
              : t("pay", {
                  amount: formatPaise(amountDue.amountMinor),
                  competition: competition.name,
                })}
          </a>
        </div>
      ) : null}
      {registration.heldFor === "consent" && registration.childId ? (
        <ButtonLink
          href={guardianChildConsentsPath(registration.childId)}
          className="mt-4"
        >
          {t("giveConsent", { name: registration.participantName })}
        </ButtonLink>
      ) : null}
      {entryCode ||
      registration.maySubmitEntry ||
      registration.hasPaymentReceipt ? (
        <div className="mt-4 flex flex-wrap gap-3">
          {entryCode || registration.maySubmitEntry ? (
            <ButtonLink
              href={
                entryCode
                  ? entryDetailPath(entryCode)
                  : newEntryPath(registration.registrationId)
              }
              variant="secondary"
              data-guide={entryCode ? undefined : "entry.choose"}
            >
              {entryCode
                ? te("viewEntry", { code: entryCode })
                : te("submitWork", { competition: competition.name })}
            </ButtonLink>
          ) : null}
          {registration.hasPaymentReceipt ? (
            <ButtonLink
              href={myRegistrationReceiptPath(registration.registrationId)}
              variant="secondary"
            >
              {t("viewReceipt")}
            </ButtonLink>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
