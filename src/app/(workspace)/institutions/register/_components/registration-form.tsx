"use client";

import { OctagonAlert } from "lucide-react";
import { useActionState, useEffect, useState, type ReactNode } from "react";

import {
  FormAlert,
  inputStyles,
  SubmitButton,
  TextField,
} from "@/components/form";
import { useAnswerFocus } from "@/components/form/use-answer-focus";
import { buttonStyles } from "@/components/site/button-styles";
import { inlineLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import {
  clearSchoolDraft,
  readSchoolDraft,
  saveSchoolDraft,
} from "@/lib/school-draft";
import type { InstitutionType } from "@/server/modules/institutions";

import { registerInstitutionAction } from "../_lib/actions";
import {
  REGISTRATION_FIELDS,
  START,
  valuesFrom,
  type RegistrationAlert,
  type RegistrationField,
  type RegistrationValues,
} from "../_lib/form-state";

type FieldLabels = { label: string; hint?: string; error: string };

export type RegistrationFormLabels = {
  sections: Record<
    "institution" | "address" | "contact" | "principal" | "authorisedPerson",
    string
  >;
  fields: Record<RegistrationField, FieldLabels>;
  types: Record<InstitutionType, string>;
  alerts: Record<RegistrationAlert, string>;
  submit: string;
  submitting: string;
  myInstitution: string;
  draft: { kept: string; restored: string; clear: string };
  /** common.callout.danger: meaning never by colour alone. */
  problem: string;
};

const TYPES: readonly InstitutionType[] = [
  "school",
  "college",
  "university",
  "other",
];

const FIELDSET =
  "flex min-w-0 flex-col gap-5 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";
const LEGEND = "px-2 text-lead font-bold text-ink";

/** The label, hint and error around a select or textarea, as TextField has. */
function Labelled({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold text-ink">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          className="flex items-start gap-2 font-semibold text-danger"
        >
          <OctagonAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
      {children}
    </div>
  );
}

function describedBy(id: string, hint?: string, error?: string) {
  return (
    [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

/**
 * Puts a draft back into the fields nobody has typed in since the page
 * came, and says whether that changed any.
 */
function fillIn(form: HTMLFormElement, draft: Record<string, string>): boolean {
  let changed = false;
  for (const field of REGISTRATION_FIELDS) {
    const input = form.elements.namedItem(field);
    const value = draft[field];
    if (
      typeof value === "string" &&
      (input instanceof HTMLInputElement ||
        input instanceof HTMLTextAreaElement ||
        input instanceof HTMLSelectElement) &&
      input.value !== value &&
      (input instanceof HTMLSelectElement || input.value === input.defaultValue)
    ) {
      input.value = value;
      changed = true;
    }
  }
  return changed;
}

/**
 * Registering an institution, in five groups. Every word comes in
 * `labels`; the action returns which fields to fix and keeps what was
 * typed. What is typed is also kept in this tab (@/lib/school-draft), so a
 * closed page or an ended session doesn't lose it.
 */
export function RegistrationForm({
  labels,
  owner,
  sentBefore,
}: {
  labels: RegistrationFormLabels;
  /** Whose draft it is: the signed-in account's id. */
  owner: string;
  /** The answers of a registration FOA sent back, to correct. */
  sentBefore?: RegistrationValues | undefined;
}) {
  const [state, formAction] = useActionState(registerInstitutionAction, {
    ...START,
    values: sentBefore ?? START.values,
  });
  const form = useAnswerFocus(state);
  const [restored, setRestored] = useState(false);
  // Once, as the form opens: later answers come back in `state`.
  useEffect(() => {
    const draft = readSchoolDraft(owner);
    if (draft && form.current && fillIn(form.current, draft)) {
      setRestored(true);
    }
  }, [owner, form]);
  const { values } = state;
  const errorOf = (field: RegistrationField) =>
    state.errors.includes(field) ? labels.fields[field].error : undefined;
  const text = (
    field: RegistrationField,
    input: Partial<Parameters<typeof TextField>[0]> = {}
  ) => (
    <TextField
      id={field}
      name={field}
      required
      defaultValue={values[field]}
      label={labels.fields[field].label}
      hint={labels.fields[field].hint}
      error={errorOf(field)}
      {...input}
    />
  );

  return (
    // A new key per submission remounts the inputs with what was typed:
    // React resets a form after its action runs.
    <form
      key={state.attempt}
      ref={form}
      action={formAction}
      onInput={(event) =>
        saveSchoolDraft(owner, valuesFrom(new FormData(event.currentTarget)))
      }
      noValidate
      className="flex flex-col gap-8"
    >
      {restored && state.attempt === 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <output className="font-semibold text-ink">
            {labels.draft.restored}
          </output>
          <button
            type="button"
            onClick={(event) => {
              clearSchoolDraft();
              event.currentTarget.form?.reset();
              setRestored(false);
              form.current
                ?.querySelector<HTMLInputElement>('[name="name"]')
                ?.focus();
            }}
            className={buttonStyles({ variant: "secondary" })}
          >
            {labels.draft.clear}
          </button>
        </div>
      ) : null}
      <p className="text-ink-muted">{labels.draft.kept}</p>
      {state.alert ? (
        <FormAlert tone="danger" label={labels.problem} tabIndex={-1}>
          <p>{labels.alerts[state.alert]}</p>
          {state.alert === "already_registered" ? (
            <p>
              <SiteLink href={APP_ROUTES.myInstitution} className={inlineLink}>
                {labels.myInstitution}
              </SiteLink>
            </p>
          ) : null}
        </FormAlert>
      ) : null}

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{labels.sections.institution}</legend>
        {text("name", { autoComplete: "organization", maxLength: 200 })}
        <Labelled
          id="type"
          label={labels.fields.type.label}
          error={errorOf("type")}
        >
          <select
            id="type"
            name="type"
            defaultValue={values.type}
            aria-describedby={describedBy("type", undefined, errorOf("type"))}
            aria-invalid={errorOf("type") ? true : undefined}
            className={inputStyles}
          >
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {labels.types[type]}
              </option>
            ))}
          </select>
        </Labelled>
        {text("expectedParticipants", {
          type: "number",
          inputMode: "numeric",
          min: 1,
          max: 100_000,
          step: 1,
        })}
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{labels.sections.address}</legend>
        <Labelled
          id="address"
          label={labels.fields.address.label}
          hint={labels.fields.address.hint}
          error={errorOf("address")}
        >
          <textarea
            id="address"
            name="address"
            required
            rows={3}
            maxLength={500}
            autoComplete="street-address"
            defaultValue={values.address}
            aria-describedby={describedBy(
              "address",
              labels.fields.address.hint,
              errorOf("address")
            )}
            aria-invalid={errorOf("address") ? true : undefined}
            className={inputStyles}
          />
        </Labelled>
        {text("pinCode", {
          type: "text",
          inputMode: "numeric",
          autoComplete: "postal-code",
          maxLength: 6,
        })}
        {text("city", { autoComplete: "address-level2", maxLength: 100 })}
        {text("state", { autoComplete: "address-level1", maxLength: 100 })}
        {text("country", { autoComplete: "country-name", maxLength: 100 })}
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{labels.sections.contact}</legend>
        {text("contactEmail", {
          type: "email",
          inputMode: "email",
          autoComplete: "email",
          spellCheck: false,
          maxLength: 254,
        })}
        {text("contactPhone", {
          type: "tel",
          inputMode: "tel",
          autoComplete: "tel",
          maxLength: 20,
        })}
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{labels.sections.principal}</legend>
        {/* Third-party principal details entered by a coordinator: keep autocomplete off. */}
        {text("principalName", { autoComplete: "off", maxLength: 200 })}
        {text("principalEmail", {
          type: "email",
          inputMode: "email",
          autoComplete: "off",
          spellCheck: false,
          maxLength: 254,
        })}
        {text("principalPhone", {
          type: "tel",
          inputMode: "tel",
          autoComplete: "off",
          maxLength: 20,
        })}
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{labels.sections.authorisedPerson}</legend>
        {text("authorisedPersonPhone", {
          type: "tel",
          inputMode: "tel",
          autoComplete: "tel",
          maxLength: 20,
        })}
      </fieldset>

      <div>
        <SubmitButton
          size="lg"
          pendingLabel={labels.submitting}
          guide="school.send"
        >
          {labels.submit}
        </SubmitButton>
      </div>
    </form>
  );
}
