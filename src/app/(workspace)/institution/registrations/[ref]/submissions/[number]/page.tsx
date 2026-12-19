import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Suspense } from "react";

import { Correction } from "@/app/_components/verification/correction";
import { ButtonLink } from "@/components/site/button-link";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import {
  APP_ROUTES,
  institutionSubmissionsPath,
  studentSubmissionPath,
} from "@/lib/app-routes";
import { uploadRuleFor } from "@/server/modules/entries/rules";
import type { StudentSubmission } from "@/server/modules/institution-submissions";
import { essayBodyText } from "@/server/rich-text/essay";

import { EntryStatusChip } from "../../../../../participant/entries/_components/entry-status";
import { EntryUpload } from "../../../../../participant/entries/_components/entry-upload";
import { EssayText } from "../../../../../participant/entries/_components/essay-text";
import { formatEntryProblem } from "../../../../../participant/entries/_lib/problem-message";
import { actingFor } from "../_lib/acting-institution";

// Render the document on each request so its scripts carry the CSP nonce
// `instant = false` lets it build with an empty static shell.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("institutionSubmissions.student");
  return { title: t("meta"), robots: { index: false, follow: false } };
}

type Props = PageProps<"/institution/registrations/[ref]/submissions/[number]">;

export default async function Page(props: Props) {
  await connection();
  const t = await getTranslations("institutionSubmissions.student");
  return (
    <Section hue="pink" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Student {...props} />
      </Suspense>
    </Section>
  );
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

async function Student({ params, searchParams }: Props) {
  const [{ ref, number }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("institutionSubmissions.student"),
  ]);
  const { app, institutionId } = await actingFor(query.institution);
  const page = institutionId
    ? await app.getStudentSubmission({
        institutionId,
        reference: ref,
        registrationNumber: number,
      })
    : null;
  if (!institutionId || !page?.ok) {
    return (
      <>
        <PageHeader
          eyebrow={t("eyebrow")}
          tile="pink"
          title={t("notFound.title")}
          lead={t("notFound.body")}
        />
        <ButtonLink
          href={
            institutionId
              ? institutionSubmissionsPath(ref, institutionId)
              : APP_ROUTES.dashboard
          }
          variant="secondary"
          className="mt-6"
        >
          {t("back")}
        </ButtonLink>
      </>
    );
  }
  return (
    <StudentView
      page={page}
      institutionId={institutionId}
      refused={Boolean(query.resubmitError)}
    />
  );
}

async function StudentView({
  page,
  institutionId,
  refused,
}: {
  page: StudentSubmission;
  institutionId: string;
  refused: boolean;
}) {
  const [t, entries, format] = await Promise.all([
    getTranslations("institutionSubmissions.student"),
    getTranslations("entries"),
    getFormatter(),
  ]);
  const { entry, upload, hold, student } = page;
  const checking =
    entry?.latestUpload === "pending" || entry?.latestUpload === "processing";
  const kind = entry?.format ?? "image";
  const outcome = (
    key: NonNullable<NonNullable<typeof entry>["latestUpload"]>
  ) =>
    kind === "image"
      ? entries(`outcome.${key}`)
      : entries(`outcomeFormat.${kind}.${key}`);
  const replacementNote = (key: "replacementChecking" | "replacementRefused") =>
    kind === "image"
      ? entries(`outcome.${key}`)
      : entries(`outcomeFormat.${kind}.${key}`);
  const uploadHeading = !upload
    ? null
    : upload.mode === "submit"
      ? t("upload.submit")
      : {
          image: t(`upload.${upload.mode}`),
          video: entries(
            upload.mode === "retry"
              ? "detail.retryVideo"
              : "detail.replaceVideo"
          ),
          essay: entries(
            upload.mode === "retry"
              ? "detail.retryEssay"
              : "detail.replaceEssay"
          ),
        }[kind];
  const replaceHint = {
    image: t("replaceHint"),
    video: t("replaceHintVideo"),
    essay: t("replaceHintEssay"),
  }[kind];
  const backHref = institutionSubmissionsPath(page.reference, institutionId);
  return (
    <>
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="pink"
        title={student.name}
        lead={t("for", {
          institution: page.institutionName,
          competition: page.competitionName,
        })}
      />
      <p className="mt-3 font-mono text-sm text-ink-muted">
        {t("number", { number: student.registrationNumber })}
      </p>
      <ButtonLink href={backHref} variant="secondary" className="mt-4">
        {t("back")}
      </ButtonLink>

      <div className={`mt-6 ${CARD}`}>
        {entry ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <dl>
                <dt className="text-sm text-ink-muted">{t("code")}</dt>
                <dd className="font-mono font-semibold text-ink">
                  {entry.code}
                </dd>
              </dl>
              <EntryStatusChip status={entry.status} format={kind} />
            </div>
            <h2 className="mt-4 text-h3 wrap-anywhere">{entry.title}</h2>
            <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-ink">
              {entry.description}
            </p>
            {entry.statement ? (
              <div className="mt-4">
                <h3 className="text-h4">{t("statement")}</h3>
                <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-ink">
                  {entry.statement}
                </p>
              </div>
            ) : null}
            {kind === "image" ? (
              entry.picture ? (
                // oxlint-disable-next-line nextjs/no-img-element -- The browser fetches the already-resized private derivative with its signed URL.
                <img
                  src={entry.picture.url}
                  alt={t("pictureAlt", { title: entry.title })}
                  width={entry.picture.width}
                  height={entry.picture.height}
                  referrerPolicy="no-referrer"
                  className="mt-4 h-auto max-w-full rounded-2xl"
                />
              ) : (
                <p className="mt-4 text-sm text-ink-muted">
                  {t("pictureUnavailable")}
                </p>
              )
            ) : null}
            {kind === "video" ? (
              entry.video ? (
                // The transcoded copy, never the original.
                // oxlint-disable-next-line jsx-a11y/media-has-caption -- A participant's own clip comes with no captions; a captions upload is a follow-up.
                <video
                  controls
                  playsInline
                  preload="metadata"
                  poster={entry.video.posterUrl ?? undefined}
                  width={entry.video.width}
                  height={entry.video.height}
                  aria-label={entries("detail.videoLabel", {
                    title: entry.title,
                  })}
                  className="mt-4 h-auto max-h-[70vh] w-full rounded-2xl bg-ink"
                >
                  <source src={entry.video.url} type="video/mp4" />
                  {entries("detail.videoFallback")}
                </video>
              ) : (
                <p className="mt-4 text-sm text-ink-muted">
                  {entries("detail.videoUnavailable")}
                </p>
              )
            ) : null}
            {kind === "essay" ? (
              entry.essay?.kind === "text" ? (
                <section
                  aria-labelledby="student-essay-heading"
                  className="mt-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 id="student-essay-heading" className="text-h4">
                      {entries("detail.essay")}
                    </h3>
                    <p className="text-sm text-ink-muted">
                      {entries("detail.wordCount", {
                        count: entry.essay.wordCount,
                      })}
                    </p>
                  </div>
                  <EssayText
                    body={entry.essay.body}
                    className="mt-2 rounded-2xl border-2 border-border p-4"
                  />
                </section>
              ) : entry.essay?.kind === "document" ? (
                <p className="mt-4">
                  {/* A short-lived signed URL to private storage, not a page. */}
                  <a
                    href={entry.essay.url}
                    rel="noreferrer"
                    className="text-link underline underline-offset-4 active:text-link-hover active:decoration-3"
                  >
                    {entries("detail.openDocument")}
                  </a>
                </p>
              ) : (
                <p className="mt-4 text-sm text-ink-muted">
                  {entries("detail.essayUnavailable")}
                </p>
              )
            ) : null}
            {entry.submittedAt ? (
              <p className="mt-4 text-sm text-ink-muted">
                {t("submittedOn", {
                  date: format.dateTime(entry.submittedAt, {
                    dateStyle: "long",
                    timeZone: "Asia/Kolkata",
                  }),
                })}
              </p>
            ) : null}
            {entry.latestUpload ? (
              <div className="mt-4 text-ink">
                <p>{outcome(entry.latestUpload)}</p>
                {entry.latestProblem ? (
                  <p className="mt-2">
                    {formatEntryProblem(
                      entries,
                      entry.latestProblem,
                      page.minArtworkShortEdgePx
                    )}
                  </p>
                ) : null}
                {entry.status === "submitted" ? (
                  <p className="mt-2">
                    {replacementNote(
                      checking ? "replacementChecking" : "replacementRefused"
                    )}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-ink">{t("noEntry")}</p>
        )}
      </div>

      {entry ? (
        <Correction
          entry={entry}
          href={studentSubmissionPath(
            page.reference,
            student.registrationNumber,
            institutionId
          )}
          canCorrect={Boolean(upload) && !checking}
          refused={refused}
        />
      ) : null}
      {upload ? (
        <section aria-labelledby="student-upload-heading" className="mt-8">
          <h2 id="student-upload-heading" className="text-h3">
            {uploadHeading}
          </h2>
          {page.closesAt ? (
            <p className="mt-2 text-ink-muted">
              {entries("deadline", {
                date: format.dateTime(page.closesAt, "longDateTime"),
              })}
            </p>
          ) : null}
          {upload.mode === "replace" ? (
            <p className="mt-2 text-ink-muted">{replaceHint}</p>
          ) : null}
          <EntryUpload
            registrationId={student.registrationId}
            options={upload.disciplines.map((value) => ({
              value,
              rule: uploadRuleFor(value)!,
            }))}
            mode={upload.mode}
            minArtworkShortEdgePx={page.minArtworkShortEdgePx}
            {...(entry?.essay?.kind === "text"
              ? { essay: essayBodyText(entry.essay.body) }
              : {})}
            {...(entry
              ? {
                  text: {
                    title: entry.title,
                    description: entry.description,
                    statement: entry.statement,
                  },
                }
              : {})}
            doneHref={studentSubmissionPath(
              page.reference,
              student.registrationNumber,
              institutionId
            )}
          />
        </section>
      ) : hold ? (
        <p className="mt-8 text-ink">
          {hold === "submission_not_open" && page.opensAt
            ? t("hold.submission_not_open_at", {
                date: format.dateTime(page.opensAt, "longDateTime"),
              })
            : t(`hold.${hold}`)}
        </p>
      ) : null}
    </>
  );
}
