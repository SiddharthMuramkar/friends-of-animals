"use client";

import { useActionState, useId } from "react";
import { FormAlert, SubmitButton } from "@/components/form";
import { resetStaffFactorsAction } from "../_lib/actions";

export function RecoveryForm({
  userId,
  labels,
}: {
  userId: string;
  labels: {
    confirm: string;
    submit: string;
    pending: string;
    problem: string;
  };
}) {
  const [error, action] = useActionState(resetStaffFactorsAction, undefined);
  const checkboxId = useId();
  return (
    <form
      action={action}
      aria-labelledby="roles-recovery"
      className="mt-3 flex flex-col gap-3"
    >
      <input type="hidden" name="userId" value={userId} />
      <div className="flex items-center gap-3">
        <input
          id={checkboxId}
          name="identityConfirmed"
          type="checkbox"
          value="confirmed"
          required
          aria-describedby="roles-recovery-hint"
          className="size-5 shrink-0"
        />
        <label
          htmlFor={checkboxId}
          className="inline-flex min-h-12 cursor-pointer items-center"
        >
          {labels.confirm}
        </label>
      </div>
      {error ? (
        <FormAlert tone="danger" label={labels.problem}>
          {error}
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
