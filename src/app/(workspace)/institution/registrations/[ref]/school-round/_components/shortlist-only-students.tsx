import { getFormatter, getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/site/button-link";
import { studentSubmissionPath } from "@/lib/app-routes";
import { SectionHeading } from "@/components/site/heading";
import { EntryStatusChip } from "@/app/(workspace)/participant/entries/_components/entry-status";
import { formatEntryProblem } from "@/app/(workspace)/participant/entries/_lib/problem-message";
import { typeNameKeys } from "@/app/(workspace)/account/files/_lib/upload";
import { productionDeps } from "@/server/deps";
import type { Settings } from "@/server/ports/settings";
import {
  canSubmitDiscipline,
  entryFileRefusal,
} from "@/server/modules/entries/capabilities";
import { DEFAULT_ESSAY_RULE } from "@/server/modules/entries/domain/essay-text";
import { formatOf, uploadRuleFor } from "@/server/modules/entries/rules";
import { SHORTLIST_ONLY_DECLARATIONS } from "@/server/modules/school-round/domain/shortlist-only";
import type { SchoolRoundView } from "@/server/modules/school-round";
import { essayBodyText } from "@/server/rich-text/essay";
import {
  ShortlistedEntryForm,
  type ShortlistedLabels,
} from "./shortlisted-entry-form";

const ERRORS = [
  "not_found",
  "not_shortlist_only",
  "not_open",
  "round_not_editable",
  "student_not_found",
  "registration_not_confirmed",
  "entry_locked",
  "discipline_not_offered",
  "discipline_required",
  "empty",
  "wrong_type",
  "too_large",
  "too_long",
  "too_many_words",
  "essay_empty",
  "essay_too_long",
  "upload_limit",
  "shortlist_invalid",
  "shortlist_full",
  "position_out_of_range",
  "position_taken",
  "declarations_invalid",
  "file_not_found",
  "upload_missing",
  "upload_rejected",
  "invalid_input",
  "signed_out",
  "forbidden",
  "storage_unavailable",
  "unknown",
] as const;

export async function ShortlistOnlyStudents({
  round,
  institutionId,
  capabilities,
  minArtworkShortEdgePx,
}: {
  round: SchoolRoundView;
  institutionId: string;
  capabilities?: Parameters<typeof entryFileRefusal>[0] & {
    settings?: Pick<Settings, "get">;
  };
  minArtworkShortEdgePx?: number;
}) {
  const [t, entries, discipline, files, format] = await Promise.all([
    getTranslations("schoolRound.shortlistOnly"),
    getTranslations("entries"),
    getTranslations("schoolRound.discipline"),
    getTranslations("files.types"),
    getFormatter(),
  ]);
  const caps = capabilities ?? productionDeps();
  const minPx =
    minArtworkShortEdgePx ??
    (caps.settings
      ? await caps.settings.get("entries.minArtworkShortEdgePx")
      : 0);
  const allowEssayDocument = !entryFileRefusal(caps, "entry_document");
  const maxWords = format.number(DEFAULT_ESSAY_RULE.maxWords);
  const labels: Omit<ShortlistedLabels, "heading" | "submit"> = {
    discipline: t("discipline"),
    choose: t("choose"),
    title: t("titleField"),
    description: t("description"),
    statement: t("statement"),
    position: t("position"),
    noPosition: t("noPosition"),
    declarations: t("declarations"),
    file: t("file"),
    photoHint: t("photoHint"),
    essay: {
      method: t("essay.method"),
      typed: t("essay.typed"),
      document: t("essay.document"),
      text: t("essay.text"),
      textHint: t("essay.textHint", { max: maxWords }),
      count: t("essay.count", { max: maxWords, count: "{count}" }),
      replace: t("essay.replace"),
      busy: t("essay.busy"),
    },
    busy: t("busy"),
    declarationLabels: Object.fromEntries(
      SHORTLIST_ONLY_DECLARATIONS.map((key) => [key, t(`declaration.${key}`)])
    ) as ShortlistedLabels["declarationLabels"],
    problem: t("problem"),
    errors: Object.fromEntries(ERRORS.map((key) => [key, t(`errors.${key}`)])),
  };
  return (
    <section
      aria-labelledby="round-shortlisted-students"
      className="flex flex-col gap-4"
    >
      <SectionHeading id="round-shortlisted-students" title={t("title")} />
      <p className="text-ink">{t("lead")}</p>
      <ul className="flex flex-col gap-4">
        {round.students.map((student) => {
          const entry = student.entry;
          const retry =
            entry?.status === "school_shortlisted" &&
            !entry.hasLiveFile &&
            (entry.upload === "failed" || entry.upload === "rejected");
          const editable =
            round.canEdit && (!entry || entry.status === "school_shortlisted");
          const canRetry =
            retry &&
            (round.competition.status === "school_judging" ||
              round.competition.status === "foa_judging");
          const choices = student.disciplines.flatMap((value) => {
            const formatKind = formatOf(value);
            const rule = uploadRuleFor(value);
            if (!formatKind || !rule || !canSubmitDiscipline(caps, value)) {
              return [];
            }
            const types = format.list(
              typeNameKeys(rule.acceptedTypes).map((key) => files(key)),
              { type: "disjunction" }
            );
            const size = format.number(rule.maxBytes / 1024 / 1024);
            return [
              {
                value,
                format: formatKind,
                rule,
                label: discipline(value),
                hint:
                  rule.maxDurationMs !== undefined
                    ? t("limitWithLength", {
                        types,
                        size,
                        minutes: format.number(rule.maxDurationMs / 60_000),
                      })
                    : rule.kind === "image" && minPx > 0
                      ? t("limitWithResolution", { types, size, minPx })
                      : t("limit", { types, size }),
              },
            ];
          });
          const availableChoices = entry
            ? choices.filter((choice) => choice.value === entry.discipline)
            : choices;
          return (
            <li
              key={student.registrationId}
              className="rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6"
            >
              <h3 className="wrap-anywhere">{student.name}</h3>
              <p className="mt-1 font-mono text-sm text-ink-muted wrap-anywhere">
                {student.registrationNumber} · {student.ageGroupLabel}
              </p>
              {entry ? (
                <>
                  <p className="mt-2 text-ink wrap-anywhere">
                    <span className="font-mono">{entry.code}</span> ·{" "}
                    {entry.title} · {discipline(entry.discipline)}
                  </p>
                  <p className="mt-2">
                    <EntryStatusChip status={entry.status} />
                  </p>
                  {entry.position ? (
                    <p className="mt-2 text-ink">
                      {t("placed", { position: entry.position })}
                    </p>
                  ) : null}
                  {entry.upload === "live" && entry.essay ? (
                    <p className="mt-2 text-ink-muted">
                      {t("upload.typed", { count: entry.essay.wordCount })}
                    </p>
                  ) : entry.upload ? (
                    <p className="mt-2 text-ink-muted">
                      {t(`upload.${entry.upload}`)}
                    </p>
                  ) : null}
                  {entry.upload === "failed" && entry.latestProblem ? (
                    <p className="mt-2 text-ink">
                      {formatEntryProblem(entries, entry.latestProblem, minPx)}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="mt-2 text-ink-muted">
                  {t(
                    round.finalised || round.closed
                      ? "notShortlisted"
                      : "noEntry"
                  )}
                </p>
              )}
              {entry?.status === "sent_back" && student.registrationNumber ? (
                <ButtonLink
                  href={studentSubmissionPath(
                    round.reference,
                    student.registrationNumber,
                    institutionId
                  )}
                >
                  {t("correct")}
                </ButtonLink>
              ) : null}
              {(editable || canRetry) && availableChoices.length ? (
                <ShortlistedEntryForm
                  key={`${student.registrationId}-${entry?.upload ?? "new"}`}
                  student={student}
                  institutionId={institutionId}
                  reference={round.reference}
                  canEdit={round.canEdit}
                  positions={round.limits.positions}
                  choices={availableChoices}
                  allowEssayDocument={allowEssayDocument}
                  {...(entry?.essay
                    ? { essay: essayBodyText(entry.essay.body) }
                    : {})}
                  labels={{
                    ...labels,
                    heading: t(
                      entry
                        ? entry.discipline === "essay"
                          ? "replaceEssayFor"
                          : "replaceFor"
                        : "createFor",
                      {
                        name: student.name,
                      }
                    ),
                    submit: t(entry ? "replace" : "create"),
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
