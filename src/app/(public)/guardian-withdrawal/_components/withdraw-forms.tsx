"use client";

import { useActionState } from "react";

import { FormAlert } from "@/components/form/form-alert";
import { SubmitButton } from "@/components/form/submit-button";

import { withdrawAction } from "../_lib/actions";

export type WithdrawChoice = {
  purpose: "participation" | "public_display";
  label: string;
  hint: string;
};

/** One child's withdrawals: a button for each one still open. */
export function WithdrawChildForm({
  childId,
  choices,
  labels,
}: {
  childId: string;
  choices: readonly WithdrawChoice[];
  labels: { withdrawing: string; problem: string };
}) {
  const [state, action] = useActionState(withdrawAction, null);
  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="childId" value={childId} />
      {state ? (
        <FormAlert tone="danger" label={labels.problem}>
          <p>{state.message}</p>
        </FormAlert>
      ) : null}
      {choices.map(({ purpose, label, hint }) => (
        <div key={purpose} className="flex flex-col items-start gap-2">
          <p className="text-ink-muted">{hint}</p>
          <SubmitButton
            name="purpose"
            value={purpose}
            variant="secondary"
            pendingLabel={labels.withdrawing}
          >
            {label}
          </SubmitButton>
        </div>
      ))}
    </form>
  );
}
