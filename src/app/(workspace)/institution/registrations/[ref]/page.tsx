import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { SubmitButton } from "@/components/form";
import { OutcomeNotice } from "@/components/form/outcome-notice";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import {
  APP_ROUTES,
  INSTITUTION_CERTIFICATES,
  institutionCompetitionsPath,
  institutionRegistrationPath,
  institutionSubmissionsPath,
  newStudentPath,
  payFeesPath,
  studentImportPath,
  studentConsentsPath,
} from "@/lib/app-routes";
import { appEnv } from "@/lib/site";
import { consentLinksActive } from "@/server/modules/consent-links/repository";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { DomainError, errorSummaryForLogs } from "@/server/errors";
import { as, currentActor, type UseCases } from "@/server/app";
import type { CertificateRenderStatus } from "@/server/modules/certificates/domain/status";
import type {
  EnrolledStudent,
  RegistrationStatus,
} from "@/server/modules/registration";

import { productionDeps } from "@/server/deps";
import {
  actingInstitutions,
  chooseInstitution,
} from "../../competitions/_lib/register-state";
import { withdrawStudentAction } from "./_lib/actions";
import { feeSummary, type FeeSummary } from "./_lib/fee-summary";
import { isStudentsOutcome } from "./_lib/student-form-state";
import {
  ParticipationDeclaration,
  SignedFormCell,
} from "./consents/_components/signed-form";

// Render the document on each request so its scripts carry the CSP nonce
// `instant = false` lets it build with an empty static shell.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("institutionRegistration.students.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type Props = PageProps<"/institution/registrations/[ref]">;

export default async function Page({ params, searchParams }: Props) {
  await connection();
  return (
    <Section hue="pink" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <Header />
      {/* The list streams in behind this boundary. */}
      <Suspense fallback={<Loading />}>
        <Students params={params} searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

async function Header() {
  const t = await getTranslations("institutionRegistration.students");
  return (
    <PageHeader
      eyebrow={t("eyebrow")}
      tile="pink"
      title={t("title")}
      lead={t("lead")}
    />
  );
}

async function Loading() {
  const t = await getTranslations("institutionRegistration.students");
  return <p className="mt-8 text-ink-muted">{t("loading")}</p>;
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

const STATUS_TONE = {
  enrolled: "green",
  confirmed: "blue",
  withdrawn: "neutral",
  // The individual route's; never on a school's list.
  pending_payment: "marigold",
  refunded: "neutral",
  // An individual's, never a school's.
  pending_guardian: "marigold",
  cancelled: "neutral",
} as const satisfies Record<RegistrationStatus, string>;

const param = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

async function Students({
  params,
  searchParams,
}: Pick<Props, "params" | "searchParams">) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const [{ ref }, query, t, callout, importWords, access] = await Promise.all([
    params,
    searchParams,
    getTranslations("institutionRegistration.students"),
    getTranslations("common.callout"),
    getTranslations("studentImport"),
    as(actor).myAccess(),
  ]);

  const institutionId = chooseInstitution(
    actingInstitutions(access.grants),
    param(query.institution)
  );
  if (!institutionId) {
    return (
      <ExplainState
        className="mt-8"
        title={t("noInstitution.title")}
        back={{ href: APP_ROUTES.dashboard, label: t("noInstitution.back") }}
      >
        <p>{t("noInstitution.body")}</p>
      </ExplainState>
    );
  }
  const list = await as(actor).listEnrolledStudents({
    institutionId,
    reference: ref,
  });
  if (!list.ok) {
    return (
      <ExplainState
        className="mt-8"
        title={t("notFound.title")}
        back={{
          href: institutionCompetitionsPath(institutionId),
          label: t("notFound.back"),
        }}
      >
        <p>{t("notFound.body")}</p>
      </ExplainState>
    );
  }

  const done = isStudentsOutcome(query.done) ? query.done : undefined;
  const named = list.students.find(
    (student) => student.registrationId === param(query.student)
  );
  const outcomeMessage = !done
    ? undefined
    : done === "enrolled" || done === "enrolledIgnored"
      ? named
        ? t(`outcome.${done}`, {
            name: named.fullName,
            group: named.ageGroupLabel,
          })
        : t("outcome.enrolledElsewhere")
      : t(`outcome.${done}`);
  const success =
    done === "enrolled" || done === "enrolledIgnored" || done === "withdrawn";
  const { enrolment } = list;
  const consentWords = await getTranslations("coordinatorConsents");
  const submissionWords = await getTranslations(
    "institutionSubmissions.roster"
  );
  const open = enrolment === "open";
  const formScope = {
    institutionId,
    registrationId: list.registrationId,
  };
  const [forms, declaration, studentCertificates] = await Promise.all([
    as(actor).listSignedFormsForRegistration(formScope),
    as(actor).schoolDeclaration(formScope),
    as(actor)
      .listInstitutionCertificates({
        institutionId,
        reference: list.reference,
      })
      .catch((error: unknown) => {
        if (error instanceof DomainError && error.code === "forbidden")
          return [];
        throw error;
      }),
  ]);
  const formsByStudent = new Map(
    forms.ok
      ? forms.students.map((student) => [student.enrolmentId, student])
      : []
  );
  const certificatesByStudent = Map.groupBy(
    studentCertificates,
    (cert) => cert.registrationId
  );

  return (
    <div className="mt-8 flex flex-col gap-8">
      <div>
        <p className="text-lead font-semibold text-ink wrap-anywhere">
          {t("for", {
            institution: list.institution.name,
            competition: list.competition.name,
          })}
        </p>
        <p className="mt-1 font-mono text-sm text-ink-muted">
          {t("reference", { reference: list.reference })}
        </p>
      </div>

      {done && outcomeMessage ? (
        <OutcomeNotice
          key={param(query.n) ?? done}
          tone={success ? "success" : "danger"}
          label={success ? callout("success") : callout("danger")}
          message={outcomeMessage}
        />
      ) : null}

      <div className="flex flex-col gap-4">
        <p className="font-semibold text-ink">
          {t("counts", {
            enrolled: list.counts.enrolled,
            confirmed: list.counts.confirmed,
            withdrawn: list.counts.withdrawn,
          })}
        </p>
        {enrolment === "open" ? (
          <div className="flex flex-wrap gap-3">
            <ButtonLink
              href={newStudentPath(list.reference, institutionId)}
              data-guide="student.add"
            >
              {t("add")}
            </ButtonLink>
            <ButtonLink
              href={studentImportPath(list.reference, institutionId)}
              variant="secondary"
              data-guide="student.import"
            >
              {importWords("dashboardLink")}
            </ButtonLink>
          </div>
        ) : (
          <p className="text-ink">{t(`enrolment.${enrolment}`)}</p>
        )}
      </div>

      <Fees
        summary={feeSummary(list.counts)}
        payHref={payFeesPath(list.reference, institutionId)}
      />
      {declaration.ok ? (
        <ParticipationDeclaration scope={formScope} state={declaration} />
      ) : null}

      {list.counts.confirmed > 0 ? (
        <p>
          <ButtonLink
            href={institutionSubmissionsPath(list.reference, institutionId)}
          >
            {submissionWords("dashboardLink")}
          </ButtonLink>
        </p>
      ) : null}

      {(await consentLinksActive(productionDeps().db, appEnv())) ? (
        <p>
          <ButtonLink
            href={studentConsentsPath(list.reference, institutionId)}
            variant="secondary"
          >
            {consentWords("manage")}
          </ButtonLink>
        </p>
      ) : null}
      <CertificateArchive
        institutionId={institutionId}
        reference={list.reference}
        result={param(query.archiveResult)}
      />
      <section aria-labelledby="students-list">
        <SectionHeading id="students-list" title={t("listTitle")} />
        {list.students.length === 0 ? (
          <p className="mt-4 text-ink-muted">{t("empty")}</p>
        ) : (
          <ul className="mt-5 flex flex-col gap-4">
            {list.students.map((student) => {
              const signedForm = formsByStudent.get(student.registrationId);
              return (
                <li key={student.registrationId} className={CARD}>
                  <StudentCard
                    student={student}
                    certificates={
                      certificatesByStudent.get(student.registrationId) ?? []
                    }
                    withdraw={
                      open && student.status === "enrolled"
                        ? { institutionId, reference: list.reference }
                        : undefined
                    }
                  />
                  {forms.ok && signedForm ? (
                    <SignedFormCell
                      scope={formScope}
                      student={signedForm}
                      studentName={student.fullName}
                      offers={forms.offers}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p>
        <ButtonLink
          href={institutionCompetitionsPath(institutionId)}
          variant="quiet"
          className="-ms-5"
        >
          {t("back")}
        </ButtonLink>
      </p>
    </div>
  );
}

/**
 * What the registration's fees come to: how many students wait for
 * their fee and how many are confirmed, and "Pay fees" while some wait.
 * Nothing before a student is enrolled.
 */
async function Fees({
  summary,
  payHref,
}: {
  summary: FeeSummary;
  payHref: string;
}) {
  if (summary.kind === "none") return null;
  const [t, payWords] = await Promise.all([
    getTranslations("payments.summary"),
    getTranslations("payments.pay"),
  ]);
  return (
    <section aria-labelledby="fees-summary" className={CARD}>
      <SectionHeading id="fees-summary" title={t("title")} />
      {summary.kind === "paid" ? (
        <p className="mt-3 text-ink">{t("paid")}</p>
      ) : null}
      <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-ink">
        {summary.kind === "unpaid" ? (
          <>
            <dt>{t("waiting")}</dt>
            <dd className="text-end font-semibold">{summary.unpaid}</dd>
          </>
        ) : null}
        <dt>{t("confirmed")}</dt>
        <dd className="text-end font-semibold">{summary.confirmed}</dd>
      </dl>
      {summary.kind === "unpaid" ? (
        // A full load: the pay page's CSP and headers come with its
        // document.
        <a
          href={payHref}
          data-guide="fees.open"
          className={cn(buttonStyles({ variant: "primary" }), "mt-5")}
        >
          {payWords("link", { count: summary.unpaid })}
        </a>
      ) : null}
    </section>
  );
}

type StudentCertificateRow = Awaited<
  ReturnType<UseCases["listInstitutionCertificates"]>
>[number];

const CERTIFICATE_RENDER_TONE = {
  rendered: "green",
  pending: "blue",
  failed: "neutral",
} as const satisfies Record<
  CertificateRenderStatus,
  "green" | "blue" | "neutral"
>;

async function StudentCard({
  student,
  certificates,
  withdraw,
}: {
  student: EnrolledStudent;
  certificates: readonly StudentCertificateRow[];
  withdraw: { institutionId: string; reference: string } | undefined;
}) {
  const [t, statuses, certsT] = await Promise.all([
    getTranslations("institutionRegistration.students"),
    getTranslations("registration.status"),
    getTranslations("certificates"),
  ]);
  const headingId = `student-${student.registrationId}`;
  return (
    <article aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id={headingId} className="text-h3 wrap-anywhere">
          {student.fullName}
        </h3>
        <Chip tone={STATUS_TONE[student.status]}>
          {statuses(student.status)}
        </Chip>
      </div>
      <p className="mt-2 text-ink">
        {t("ageGroup", { label: student.ageGroupLabel })}
      </p>
      {student.grade ? (
        <p className="mt-1 text-ink-muted wrap-anywhere">
          {t("grade", { grade: student.grade })}
        </p>
      ) : null}
      {student.registrationNumber ? (
        <p className="mt-1 font-mono text-ink">
          {t("number", { number: student.registrationNumber })}
        </p>
      ) : null}
      {certificates.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
          {certificates.map((cert) => (
            <li
              key={cert.id}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-ink">
                  {certsT(`type.${cert.type}`)}
                </span>
                <span className="font-mono text-sm text-ink-muted">
                  {cert.number}
                </span>
                <Chip tone={CERTIFICATE_RENDER_TONE[cert.renderStatus]}>
                  {certsT(`renderStatus.${cert.renderStatus}`)}
                </Chip>
              </div>
              {cert.downloadable ? (
                <a
                  href={`/api/certificates/${cert.id}/pdf`}
                  className={buttonStyles({ variant: "secondary" })}
                >
                  <span aria-hidden="true">{certsT("download")}</span>
                  <span className="sr-only">
                    {certsT("institution.downloadFor", {
                      student: student.fullName,
                      number: cert.number,
                    })}
                  </span>
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {withdraw ? (
        <form action={withdrawStudentAction} className="mt-4">
          <input
            type="hidden"
            name="institutionId"
            value={withdraw.institutionId}
          />
          <input type="hidden" name="reference" value={withdraw.reference} />
          <input
            type="hidden"
            name="registrationId"
            value={student.registrationId}
          />
          <SubmitButton variant="secondary" pendingLabel={t("withdrawing")}>
            {/* One sentence for screen readers, starting with the visible
                word (WCAG 2.5.3). */}
            <span aria-hidden="true">{t("withdraw")}</span>
            <span className="sr-only">
              {t("withdrawName", { name: student.fullName })}
            </span>
          </SubmitButton>
        </form>
      ) : null}
    </article>
  );
}

async function requestCertificateArchive(
  institutionId: string,
  reference: string
) {
  "use server";
  let outcome = "error";
  try {
    const result = await as(
      await currentActor()
    ).requestInstitutionCertificateArchive({ institutionId, reference });
    outcome = result.ok
      ? "requested"
      : result.error === "too_large"
        ? "tooLarge"
        : result.error === "storage_unavailable"
          ? "storageUnavailable"
          : "error";
  } catch (error) {
    if (!(error instanceof DomainError) || error.code !== "forbidden")
      throw new Error(
        `Certificate archive request failed: ${errorSummaryForLogs(error)}`
      );
  }
  redirect(
    `${institutionRegistrationPath(reference, institutionId)}&archiveResult=${outcome}`
  );
}

async function CertificateArchive({
  institutionId,
  reference,
  result,
}: {
  institutionId: string;
  reference: string;
  result: string | undefined;
}) {
  const t = await getTranslations("certificates.archive");
  let view;
  try {
    view = await as(await currentActor()).getInstitutionCertificateArchive({
      institutionId,
      reference,
    });
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") return null;
    throw new Error(
      `Certificate archive query failed: ${errorSummaryForLogs(error)}`
    );
  }
  const path = institutionRegistrationPath(reference, institutionId);
  return (
    <section
      className={CARD + " grid gap-3"}
      aria-labelledby="certificate-archive"
    >
      <SectionHeading id="certificate-archive" title={t("title")} />
      <p>{t("lead")}</p>
      {result && (
        <output>
          {t(
            result === "requested"
              ? "requested"
              : result === "tooLarge"
                ? "tooLarge"
                : result === "storageUnavailable"
                  ? "storageUnavailable"
                  : "error"
          )}
        </output>
      )}
      <p>
        {view.count === 0
          ? t("none")
          : t("count", { ready: view.readyCount, total: view.count })}
      </p>
      {view.count > 0 && view.count !== view.readyCount && (
        <>
          <p>{t("waiting")}</p>
          {view.readyCount > 0 && <p>{t("individualHint")}</p>}
        </>
      )}
      {view.count > 0 &&
        !view.storageAvailable &&
        view.archive?.status !== "ready" &&
        result !== "storageUnavailable" && <p>{t("storageUnavailable")}</p>}
      {view.storageAvailable && view.archive?.status === "pending" && (
        <p>{t("pending")}</p>
      )}
      {view.archive?.status === "failed" && <p>{t("failed")}</p>}
      {view.archive?.status === "ready" && (
        <>
          <p>{t("ready")}</p>
          <a
            className={buttonStyles({ variant: "primary" })}
            href={`/api/certificates/archives/${view.archive.id}`}
          >
            {t("download")}
          </a>
        </>
      )}
      {view.storageAvailable &&
        view.count > 0 &&
        view.count === view.readyCount &&
        (!view.archive || view.archive.status === "failed") && (
          <form
            action={requestCertificateArchive.bind(
              null,
              institutionId,
              reference
            )}
            aria-labelledby="certificate-archive"
          >
            <SubmitButton pendingLabel={t("preparing")}>
              {t("prepare")}
            </SubmitButton>
          </form>
        )}
      {view.count > 0 && view.archive?.status !== "ready" && (
        <a href={path} className={buttonStyles({ variant: "secondary" })}>
          {t("refresh")}
        </a>
      )}
      {view.count > 0 && (
        <ButtonLink href={INSTITUTION_CERTIFICATES} variant="secondary">
          {t("viewAll")}
        </ButtonLink>
      )}
    </section>
  );
}
