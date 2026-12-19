import { getFormatter, getTranslations } from "next-intl/server";
import type { ComponentProps } from "react";

import { typeNameKeys } from "@/app/(workspace)/account/files/_lib/upload";
import { productionDeps } from "@/server/deps";
import { entryFileRefusal } from "@/server/modules/entries/capabilities";
import type { Discipline } from "@/server/modules/competitions/domain/vocabulary";
import { DEFAULT_ESSAY_RULE } from "@/server/modules/entries/domain/essay-text";
import type {
  UploadKind,
  UploadRule,
} from "@/server/modules/entries/domain/upload-rules";
import { formatOf } from "@/server/modules/entries/rules";

import {
  EntryUploadForm,
  type FormError,
  type UploadLabels,
} from "./entry-upload-form";

type Props = Omit<
  ComponentProps<typeof EntryUploadForm>,
  "labels" | "options" | "allowEssayDocument"
> & {
  options: readonly { value: Discipline; rule: UploadRule }[];
  /** Minimum short edge (pixels) for artwork images; 0 when disabled. */
  minArtworkShortEdgePx?: number;
  capabilities?: Parameters<typeof entryFileRefusal>[0];
};

const KINDS = ["image", "video", "document"] as const satisfies UploadKind[];

/** Errors whose words name the kind of file; the rest are shared.*/
const KIND_ERRORS = [
  "empty",
  "wrong_type",
  "too_large",
  "upload_missing",
  "upload_rejected",
  "invalid_input",
  "discipline_required",
  "too_long",
] as const satisfies FormError[];

const SHARED_ERRORS = [
  "shortlist_only",
  "registration_not_confirmed",
  "participation_consent_required",
  "school_consent_paused",
  "school_declaration_required",
  "participation_withdrawn",
  "discipline_not_offered",
  "too_many_words",
  "submission_not_open",
  "deadline_passed",
  "resubmission_closed",
  "entry_locked",
  "upload_limit",
  "file_not_found",
  "signed_out",
  "forbidden",
  "storage_unavailable",
  "unknown",
] as const satisfies FormError[];

export async function EntryUpload({
  options,
  minArtworkShortEdgePx = 0,
  capabilities,
  ...props
}: Props) {
  const [form, errors, typeName, disciplineName, format] = await Promise.all([
    getTranslations("entries.form"),
    getTranslations("entries.errors"),
    getTranslations("files.types"),
    getTranslations("adminCompetitions.vocabulary.discipline"),
    getFormatter(),
  ]);
  const caps = capabilities ?? productionDeps();
  const maxWords = format.number(DEFAULT_ESSAY_RULE.maxWords);

  const errorsFor = (kind: UploadKind) =>
    Object.fromEntries([
      ...SHARED_ERRORS.map((key) => [key, errors(key)]),
      ...KIND_ERRORS.map((key) => [key, errors(`${kind}.${key}`)]),
    ]) as Record<FormError, string>;

  const labels: UploadLabels = {
    form: {
      details: form("details"),
      discipline: form("discipline"),
      chooseDiscipline: form("chooseDiscipline"),
      title: form("title"),
      titleRequired: form("titleRequired"),
      description: form("description"),
      descriptionRequired: form("descriptionRequired"),
      statement: form("statement"),
      previewAlt: form("previewAlt"),
      problem: form("problem"),
      measuring: form("measuring"),
      // The form fills in {date} when the server returns a future opensAt.
      submissionNotOpenAt: errors("submission_not_open_at", { date: "{date}" }),
      ...(minArtworkShortEdgePx > 0
        ? {
            resolutionTooLowHint: form("resolutionTooLowHint", {
              minPx: minArtworkShortEdgePx,
              width: "{width}",
              height: "{height}",
            }),
          }
        : {}),
    },
    kinds: Object.fromEntries(
      KINDS.map((kind) => [
        kind,
        {
          file: form(`${kind}.file`),
          submit: form("submit"),
          replace: form(`${kind}.replace`),
          retry: form(`${kind}.retry`),
          busy: form(`${kind}.busy`),
        },
      ])
    ) as UploadLabels["kinds"],
    essay: {
      method: form("essay.method"),
      typed: form("essay.typed"),
      document: form("essay.document"),
      text: form("essay.text"),
      textHint: form("essay.textHint", { max: maxWords }),
      textRequired: form("essay.textRequired"),
      // The form fills in {count} as the participant types.
      count: form("essay.count", { max: maxWords, count: "{count}" }),
      submit: form("submit"),
      replace: form("essay.replace"),
      retry: form("essay.retry"),
      busy: form("essay.busy"),
    },
    errors: Object.fromEntries(
      KINDS.map((kind) => [kind, errorsFor(kind)])
    ) as UploadLabels["errors"],
  };

  return (
    <EntryUploadForm
      {...props}
      allowEssayDocument={!entryFileRefusal(caps, "entry_document")}
      options={options.map(({ value, rule }) => {
        const types = format.list(
          typeNameKeys(rule.acceptedTypes).map((key) => typeName(key)),
          { type: "disjunction" }
        );
        const size = format.number(rule.maxBytes / (1024 * 1024));
        return {
          value,
          rule,
          format: formatOf(value) ?? "image",
          label: disciplineName(value),
          ...(rule.kind === "image" && minArtworkShortEdgePx > 0
            ? { minShortEdgePx: minArtworkShortEdgePx }
            : {}),
          hint:
            rule.maxDurationMs !== undefined
              ? form("limitWithLength", {
                  types,
                  size,
                  minutes: format.number(rule.maxDurationMs / 60_000),
                })
              : rule.kind === "image" && minArtworkShortEdgePx > 0
                ? form("limitWithResolution", {
                    types,
                    size,
                    minPx: minArtworkShortEdgePx,
                  })
                : form("limit", { types, size }),
        };
      })}
      labels={labels}
    />
  );
}
