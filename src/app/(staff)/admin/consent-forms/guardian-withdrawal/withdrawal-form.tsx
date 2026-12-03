"use client";

import { useActionState } from "react";

import {
  FormAlert,
  SelectField,
  SubmitButton,
  TextField,
} from "@/components/form";
import type { Messages } from "@/i18n/messages";

import { findStudentAction, recordWithdrawalAction } from "./actions";

type Labels = Messages["adminConsentForms"]["guardianWithdrawal"];
type Lookup = Extract<
  Awaited<ReturnType<typeof findStudentAction>>,
  { ok: true }
>;

export function WithdrawalForm({
  labels,
  problem,
  success,
}: {
  labels: Labels;
  problem: string;
  success: string;
}) {
  const [lookup, findStudent] = useActionState(findStudentAction, undefined);

  return (
    <div className="mt-8 grid gap-8">
      <form
        action={findStudent}
        aria-label={labels.lookup}
        className="grid gap-4"
      >
        <TextField
          id="withdrawal-school-reference"
          name="schoolReference"
          label={labels.schoolReference}
          required
          maxLength={32}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <TextField
          id="withdrawal-student-name"
          name="studentName"
          label={labels.studentName}
          required
          maxLength={120}
          autoComplete="off"
        />
        {lookup && !lookup.ok ? (
          <FormAlert tone="danger" label={problem}>
            {labels.errors[lookup.error]}
          </FormAlert>
        ) : null}
        <div>
          <SubmitButton pendingLabel={labels.searching}>
            {labels.lookup}
          </SubmitButton>
        </div>
      </form>
      {lookup?.ok ? (
        <RecordForm
          key={lookup.students
            .map(({ registrationId }) => registrationId)
            .join(",")}
          lookup={lookup}
          labels={labels}
          problem={problem}
          success={success}
        />
      ) : null}
    </div>
  );
}

function RecordForm({
  lookup,
  labels,
  problem,
  success,
}: {
  lookup: Lookup;
  labels: Labels;
  problem: string;
  success: string;
}) {
  const [result, submit] = useActionState(
    recordWithdrawalAction.bind(null, lookup.schoolReference),
    undefined
  );

  return (
    <form
      action={submit}
      aria-labelledby="withdrawal-confirm-title"
      className="grid gap-4"
    >
      <h2 id="withdrawal-confirm-title" className="text-h3">
        {labels.confirm}
      </h2>
      <p>{labels.verifyHelp}</p>
      <SelectField
        id="withdrawal-enrolment"
        name="registrationId"
        label={labels.enrolment}
        placeholder={labels.choose}
        options={lookup.students.map((student) => ({
          value: student.registrationId,
          label: [
            student.fullName,
            student.schoolName,
            student.competitionName,
            student.rollNumber,
            student.registrationNumber,
          ]
            .filter(Boolean)
            .join(" · "),
        }))}
        required
      />
      <SelectField
        id="withdrawal-purpose"
        name="purpose"
        label={labels.purpose}
        placeholder={labels.choose}
        options={[
          { value: "participation", label: labels.participation },
          { value: "public_display", label: labels.publicDisplay },
        ]}
        required
      />
      <SelectField
        id="withdrawal-verification"
        name="verification"
        label={labels.verification}
        placeholder={labels.choose}
        options={[
          { value: "staff_verified", label: labels.staffVerified },
          { value: "school_confirmed", label: labels.schoolConfirmed },
        ]}
        required
      />
      {result ? (
        result.ok ? (
          <FormAlert tone="success" label={success}>
            {result.changed ? labels.recorded : labels.alreadyRecorded}
          </FormAlert>
        ) : (
          <FormAlert tone="danger" label={problem}>
            {labels.errors[result.error]}
          </FormAlert>
        )
      ) : null}
      <div>
        <SubmitButton pendingLabel={labels.recording}>
          {labels.record}
        </SubmitButton>
      </div>
    </form>
  );
}
