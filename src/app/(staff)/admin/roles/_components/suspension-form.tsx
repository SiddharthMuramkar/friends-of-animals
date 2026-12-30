"use client";

import { useActionState } from "react";

import { FormAlert, SubmitButton, TextAreaField } from "@/components/form";

import { changeSuspensionAction } from "../_lib/actions";

/** Suspends the account, or lifts its suspension. */
export function SuspensionForm({
  userId,
  change,
  reasonMax,
  labels,
}: {
  userId: string;
  change: "suspended" | "lifted";
  reasonMax: number;
  labels: {
    reason: string;
    reasonHint: string;
    submit: string;
    pending: string;
    problem: string;
  };
}) {
  const [view, action] = useActionState(
    changeSuspensionAction.bind(null, change),
    { reason: "" }
  );
  return (
    <form
      action={action}
      aria-labelledby="roles-suspension"
      className="mt-3 flex flex-col gap-3"
    >
      <input type="hidden" name="userId" value={userId} />
      {change === "suspended" ? (
        <TextAreaField
          id="suspension-reason"
          name="reason"
          required
          rows={3}
          maxLength={reasonMax}
          defaultValue={view.reason}
          label={labels.reason}
          hint={labels.reasonHint}
        />
      ) : null}
      {view.error ? (
        <FormAlert tone="danger" label={labels.problem}>
          {view.error}
        </FormAlert>
      ) : null}
      <div>
        <SubmitButton variant="secondary" pendingLabel={labels.pending}>
          {labels.submit}
        </SubmitButton>
      </div>
    </form>
  );
}
