"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  TextField,
  TextAreaField,
  SelectField,
  FormAlert,
} from "@/components/form";
import { buttonStyles } from "@/components/site/button-styles";
import { putHeaders } from "@/app/(workspace)/account/files/_lib/upload";
import { readVideoLength } from "@/lib/video-length";
import { ENTRY_TEXT_LIMITS } from "@/server/modules/entries/domain/entry-text";
import {
  checkEssayText,
  countWords,
  DEFAULT_ESSAY_RULE,
  normaliseEssayText,
} from "@/server/modules/entries/domain/essay-text";
import {
  acceptAttribute,
  checkUpload,
} from "@/server/modules/entries/domain/upload-rules";
import type { UploadRule } from "@/server/modules/entries/domain/upload-rules";
import { formatOf, type EntryFormat } from "@/server/modules/entries/rules";
import { SHORTLIST_ONLY_DECLARATIONS } from "@/server/modules/school-round/domain/shortlist-only";
import type { RoundStudent } from "@/server/modules/school-round/use-cases/get-school-round";
import {
  startShortlistedEntryAction,
  completeShortlistedEntryAction,
  submitShortlistedEssayTextAction,
} from "../_lib/actions";

export type ShortlistedLabels = {
  heading: string;
  discipline: string;
  choose: string;
  title: string;
  description: string;
  statement: string;
  position: string;
  noPosition: string;
  declarations: string;
  declarationLabels: Record<
    (typeof SHORTLIST_ONLY_DECLARATIONS)[number],
    string
  >;
  file: string;
  photoHint: string;
  essay: {
    method: string;
    typed: string;
    document: string;
    text: string;
    textHint: string;
    /** "{count} of 1,500 words", with {count} filled in as you type. */
    count: string;
    replace: string;
    busy: string;
  };
  submit: string;
  busy: string;
  problem: string;
  errors: Record<string, string>;
};

export type ShortlistedChoice = {
  value: string;
  label: string;
  format?: EntryFormat;
  rule: UploadRule;
  hint: string;
};

export type ShortlistedSubmitDeps = {
  start: typeof startShortlistedEntryAction;
  complete: typeof completeShortlistedEntryAction;
  submitEssay: typeof submitShortlistedEssayTextAction;
  put: (
    url: string,
    body: Blob,
    headers: Record<string, string>
  ) => Promise<void>;
  readVideoLength: (file: File) => Promise<number | null>;
};

export type ShortlistedSubmitOutcome =
  | { ok: true }
  | { ok: false; error: string };

const DEFAULT_SUBMIT_DEPS: ShortlistedSubmitDeps = {
  start: startShortlistedEntryAction,
  complete: completeShortlistedEntryAction,
  submitEssay: submitShortlistedEssayTextAction,
  put: async (url, body, headers) => {
    // If the PUT response is lost, the completion still checks whether the bytes arrived.
    await fetch(url, { method: "PUT", headers, body }).catch(() => null);
  },
  readVideoLength,
};

export async function submitShortlistedEntry(
  input: {
    data: FormData;
    institutionId: string;
    reference: string;
    registrationId: string;
    discipline: string;
    choice: ShortlistedChoice | undefined;
    typing?: boolean;
    canEdit: boolean;
    currentPosition: number | null;
    measuredLength?: Promise<number | null> | null;
  },
  deps: ShortlistedSubmitDeps = DEFAULT_SUBMIT_DEPS
): Promise<ShortlistedSubmitOutcome> {
  const field = (name: string) => {
    const value = input.data.get(name);
    return typeof value === "string" ? value : "";
  };
  if (!input.choice) return { ok: false, error: "discipline_required" };
  const target = {
    institutionId: input.institutionId,
    reference: input.reference,
    registrationId: input.registrationId,
    discipline: input.discipline,
  };
  const position = input.canEdit
    ? input.data.get("position")
      ? Number(field("position"))
      : null
    : input.currentPosition;
  const declarations = input.data
    .getAll("declarations")
    .filter((value): value is string => typeof value === "string");

  if (input.typing) {
    const essay = field("essay");
    const checked = checkEssayText(essay, DEFAULT_ESSAY_RULE);
    if (!checked.ok) return { ok: false, error: checked.reason };
    try {
      const result = await deps.submitEssay({
        ...target,
        title: field("title"),
        description: field("description"),
        statement: field("statement"),
        essay,
        position,
        declarations,
      });
      if (!result.ok) {
        return {
          ok: false,
          error:
            result.error === "shortlist_invalid"
              ? (result.problems[0]?.code ?? result.error)
              : result.error,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "unknown" };
    }
  }

  const file = input.data.get("file");
  if (!(file instanceof File)) return { ok: false, error: "empty" };
  const initial = checkUpload(
    { name: file.name, type: file.type, size: file.size },
    input.choice.rule
  );
  if (!initial.ok) return { ok: false, error: initial.reason };
  try {
    const durationMs =
      input.choice.rule.kind === "video"
        ? await (input.measuredLength ?? deps.readVideoLength(file))
        : undefined;
    if (durationMs !== undefined) {
      const check = checkUpload(
        { name: file.name, type: file.type, size: file.size, durationMs },
        input.choice.rule
      );
      if (!check.ok) return { ok: false, error: check.reason };
    }
    const grant = await deps.start({
      ...target,
      file: {
        name: file.name,
        type: file.type,
        size: file.size,
        ...(durationMs === undefined ? {} : { durationMs }),
      },
      restartPendingUpload: true,
    });
    if (!grant.ok) {
      return {
        ok: false,
        error:
          grant.error === "shortlist_invalid"
            ? (grant.problems[0]?.code ?? grant.error)
            : grant.error,
      };
    }
    await deps.put(grant.uploadUrl, file, putHeaders(grant.headers));
    const result = await deps.complete({
      ...target,
      fileId: grant.fileId,
      title: field("title"),
      description: field("description"),
      statement: field("statement"),
      position,
      declarations,
    });
    if (!result.ok) {
      return {
        ok: false,
        error:
          result.error === "shortlist_invalid"
            ? (result.problems[0]?.code ?? result.error)
            : result.error,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "unknown" };
  }
}

export function ShortlistedEntryForm({
  student,
  institutionId,
  reference,
  choices,
  positions,
  canEdit,
  allowEssayDocument = false,
  essay: typedBefore,
  labels,
}: {
  student: RoundStudent;
  institutionId: string;
  reference: string;
  choices: ShortlistedChoice[];
  positions: number;
  canEdit: boolean;
  allowEssayDocument?: boolean;
  /** The live typed essay, which a replacement starts from. */
  essay?: string;
  labels: ShortlistedLabels;
}) {
  const id = useId();
  const router = useRouter();
  const text = student.entry;
  const [discipline, setDiscipline] = useState<string>(
    text?.discipline ?? (choices.length === 1 ? choices[0]!.value : "")
  );
  const [method, setMethod] = useState<"typed" | "document">(
    !text || typedBefore !== undefined ? "typed" : "document"
  );
  const [essayText, setEssayText] = useState(typedBefore ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const measuring = useRef<{
    file: File;
    promise: Promise<number | null>;
  } | null>(null);
  const choice = choices.find((each) => each.value === discipline);
  const isEssay = choice
    ? (choice.format ?? formatOf(choice.value)) === "essay"
    : false;
  const typing = isEssay && (!allowEssayDocument || method === "typed");
  const words = typing ? countWords(normaliseEssayText(essayText)) : 0;
  const overWords = words > DEFAULT_ESSAY_RULE.maxWords;
  const errorMessage = error
    ? typing && error === "empty"
      ? (labels.errors.essay_empty ?? labels.errors.empty)
      : typing && error === "too_long"
        ? (labels.errors.essay_too_long ?? labels.errors.too_long)
        : (labels.errors[error] ?? labels.errors.unknown)
    : null;
  const fail = (code: string) => {
    setError(code);
    requestAnimationFrame(() => notice.current?.focus());
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const file = typing ? null : data.get("file");
    const measuredLength =
      file instanceof File && measuring.current?.file === file
        ? measuring.current.promise
        : null;
    setError(null);
    setBusy(true);
    try {
      const outcome = await submitShortlistedEntry({
        data,
        institutionId,
        reference,
        registrationId: student.registrationId,
        discipline,
        choice,
        typing,
        canEdit,
        currentPosition: text?.position ?? null,
        measuredLength,
      });
      if (!outcome.ok) {
        fail(outcome.error);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt-4">
      <summary className="min-h-11 cursor-pointer rounded-lg font-semibold text-ink active:bg-surface-muted active:opacity-80">
        {labels.heading}
      </summary>
      <form
        aria-label={labels.heading}
        onSubmit={submit}
        className="mt-3 flex flex-col gap-4"
      >
        {errorMessage ? (
          <FormAlert
            ref={notice}
            tabIndex={-1}
            tone="danger"
            label={labels.problem}
          >
            {errorMessage}
          </FormAlert>
        ) : null}
        {text ? (
          <p className="font-semibold text-ink">
            {labels.discipline}: {choice?.label}
          </p>
        ) : (
          <SelectField
            id={`${id}-discipline`}
            name="discipline"
            label={labels.discipline}
            options={choices}
            placeholder={labels.choose}
            required
            value={discipline}
            onChange={(event) => {
              setDiscipline(event.target.value);
              measuring.current = null;
              setError(null);
            }}
          />
        )}
        {/* Artwork title, description, statement and essay: no personal autocomplete token applies. */}
        <TextField
          id={`${id}-title`}
          name="title"
          label={labels.title}
          defaultValue={text?.title}
          required
          maxLength={ENTRY_TEXT_LIMITS.title}
        />
        <TextAreaField
          id={`${id}-description`}
          name="description"
          label={labels.description}
          defaultValue={text?.description}
          required
          maxLength={ENTRY_TEXT_LIMITS.description}
          rows={3}
        />
        <TextAreaField
          id={`${id}-statement`}
          name="statement"
          label={labels.statement}
          defaultValue={text?.statement ?? ""}
          maxLength={ENTRY_TEXT_LIMITS.statement}
          rows={2}
        />
        {canEdit && positions > 0 ? (
          <SelectField
            id={`${id}-position`}
            name="position"
            label={labels.position}
            options={Array.from({ length: positions }, (_, n) => ({
              value: String(n + 1),
              label: String(n + 1),
            }))}
            defaultValue={text?.position?.toString() ?? ""}
            placeholder={labels.noPosition}
          />
        ) : null}
        {isEssay && allowEssayDocument ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 font-semibold text-ink">
              {labels.essay.method}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["typed", "document"] as const).map((value) => (
                <label
                  key={value}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border-2 border-border-strong bg-surface px-4 py-2 active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.98] has-checked:border-link"
                >
                  <input
                    type="radio"
                    name={`${id}-essay-method`}
                    value={value}
                    checked={method === value}
                    onChange={() => {
                      setMethod(value);
                      setError(null);
                    }}
                    className="size-5 shrink-0 accent-link"
                  />
                  <span>{labels.essay[value]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        {typing ? (
          <div className="flex flex-col gap-2">
            <TextAreaField
              id={`${id}-essay`}
              name="essay"
              label={labels.essay.text}
              hint={labels.essay.textHint}
              value={essayText}
              onChange={(event) => {
                setEssayText(event.target.value);
                if (error) setError(null);
              }}
              maxLength={DEFAULT_ESSAY_RULE.maxChars}
              rows={14}
              required
            />
            <p
              aria-live="polite"
              className={
                overWords
                  ? "text-sm font-semibold text-danger"
                  : "text-sm text-ink-muted"
              }
            >
              {labels.essay.count.replace("{count}", String(words))}
            </p>
          </div>
        ) : (
          <TextField
            id={`${id}-file`}
            name="file"
            type="file"
            required
            label={labels.file}
            accept={choice ? acceptAttribute(choice.rule) : undefined}
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              measuring.current =
                chosen && choice?.rule.kind === "video"
                  ? { file: chosen, promise: readVideoLength(chosen) }
                  : null;
            }}
            hint={
              choice
                ? choice.rule.kind === "image"
                  ? `${choice.hint} ${labels.photoHint}`
                  : choice.hint
                : labels.photoHint
            }
          />
        )}
        <fieldset className="flex flex-col gap-2 pointer-coarse:gap-2.5">
          <legend className="font-semibold text-ink">
            {labels.declarations}
          </legend>
          {SHORTLIST_ONLY_DECLARATIONS.map((key) => (
            <label
              key={key}
              className="flex min-h-11 items-start gap-3 text-ink"
            >
              <input
                type="checkbox"
                name="declarations"
                value={key}
                required
                className="mt-1 size-5 shrink-0 accent-green-700"
              />
              {labels.declarationLabels[key]}
            </label>
          ))}
        </fieldset>
        <div>
          <button
            type="submit"
            className={buttonStyles({ variant: "primary" })}
            disabled={busy}
          >
            {busy
              ? typing
                ? labels.essay.busy
                : labels.busy
              : typing && text
                ? labels.essay.replace
                : labels.submit}
          </button>
        </div>
      </form>
    </details>
  );
}
