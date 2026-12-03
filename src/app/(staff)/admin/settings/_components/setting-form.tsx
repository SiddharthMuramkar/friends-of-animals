"use client";

import { useActionState } from "react";

import { FormAlert, SubmitButton, TextField } from "@/components/form";
import type { SettingInput } from "@/server/modules/settings";

import { changeSettingAction, type SettingFormView } from "../_lib/actions";
import { IDLE } from "../_lib/form-state";

export type SettingFormLabels = {
  /** The legend of an On/Off choice, or the label of a number. */
  newValue: string;
  /** "A whole number from 1 to 24." for a number; the length for text. */
  range?: string;
  on: string;
  off: string;
  choices?: Record<string, string>;
  signOff?: { label: string; hint: string };
  save: string;
  saving: string;
  done: string;
  problem: string;
};

/**
 * Changes one setting: an On/Off choice, a whole number or a line of
 * text, then Save. The
 * outcome shows above the field; a refused number stays as typed, with
 * the reason beside it. `value` is what applies now; the page refreshes
 * after a save, so it is the new value from then on.
 */
export function SettingForm({
  idPrefix,
  settingKey,
  input,
  value,
  labels,
}: {
  /** Starts the id of the field and of its error; the page's, per setting. */
  idPrefix: string;
  settingKey: string;
  input: SettingInput;
  value: boolean | number | string;
  labels: SettingFormLabels;
}) {
  const [view, formAction] = useActionState<SettingFormView, FormData>(
    changeSettingAction,
    IDLE
  );
  const invalid = view.status === "invalid";
  const options =
    input.kind === "boolean"
      ? [
          { option: "true", label: labels.on },
          { option: "false", label: labels.off },
        ]
      : input.kind === "choice"
        ? input.options.map((option) => ({
            option,
            label: labels.choices?.[option] ?? option,
          }))
        : null;

  return (
    // noValidate: the server says what's wrong, in FOA's words, the same
    // way for every browser.
    <form
      action={formAction}
      noValidate
      aria-labelledby={`${idPrefix}-title`}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="key" value={settingKey} />

      {view.status === "saved" || view.status === "unchanged" ? (
        <FormAlert tone="success" label={labels.done}>
          <p>{view.message}</p>
        </FormAlert>
      ) : view.status === "refused" ? (
        <FormAlert tone="danger" label={labels.problem}>
          <p>{view.message}</p>
        </FormAlert>
      ) : null}

      {options !== null ? (
        <fieldset
          aria-describedby={invalid ? `${idPrefix}-error` : undefined}
          className="flex flex-col gap-2"
        >
          <legend className="font-semibold text-ink">{labels.newValue}</legend>
          {invalid ? (
            <p id={`${idPrefix}-error`} className="font-semibold text-danger">
              {view.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {options.map(({ option, label }) => (
              <div
                key={option}
                className="inline-flex min-h-12 items-center gap-3 rounded-full border-2 border-border-strong bg-surface px-4 font-semibold text-ink hover:border-ink has-checked:border-ink has-checked:bg-surface-muted has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
              >
                <input
                  id={`${idPrefix}-${option}`}
                  type="radio"
                  name="value"
                  value={option}
                  defaultChecked={String(value) === option}
                  aria-invalid={invalid || undefined}
                  className="size-5 accent-ink"
                />
                <label
                  htmlFor={`${idPrefix}-${option}`}
                  className="cursor-pointer py-3"
                >
                  {label}
                </label>
              </div>
            ))}
          </div>
        </fieldset>
      ) : input.kind === "text" ? (
        <TextField
          id={`${idPrefix}-value`}
          name="value"
          type="text"
          maxLength={input.maxLength}
          defaultValue={invalid ? view.entered : String(value)}
          label={labels.newValue}
          hint={labels.range}
          error={invalid ? view.message : undefined}
          className="max-w-xl"
        />
      ) : input.kind === "integer" ? (
        <TextField
          id={`${idPrefix}-value`}
          name="value"
          type="number"
          inputMode="numeric"
          min={input.min}
          max={input.max}
          step={1}
          required
          defaultValue={invalid ? view.entered : String(value)}
          label={labels.newValue}
          hint={labels.range}
          error={invalid ? view.message : undefined}
          className="max-w-xs"
        />
      ) : null}

      {labels.signOff ? (
        <TextField
          id={`${idPrefix}-sign-off`}
          name="signOffIssue"
          type="text"
          inputMode="numeric"
          maxLength={11}
          label={labels.signOff.label}
          hint={labels.signOff.hint}
          className="max-w-xs"
        />
      ) : null}

      <div>
        <SubmitButton pendingLabel={labels.saving}>{labels.save}</SubmitButton>
      </div>
    </form>
  );
}
