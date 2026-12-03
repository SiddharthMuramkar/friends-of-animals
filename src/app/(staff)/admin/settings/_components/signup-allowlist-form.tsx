"use client";

import { useActionState } from "react";

import { FormAlert, SubmitButton, TextField } from "@/components/form";

import { changeSignupAllowlistAction } from "../_lib/actions";

export function SignupAllowlistForm({
  labelId,
  entryId,
  emailLabel,
  actionLabel,
  pendingLabel,
  doneLabel,
  problemLabel,
}: {
  labelId: string;
  entryId?: string;
  emailLabel?: string;
  actionLabel: string;
  pendingLabel: string;
  doneLabel: string;
  problemLabel: string;
}) {
  const [result, action] = useActionState(changeSignupAllowlistAction, null);
  return (
    <form
      action={action}
      aria-labelledby={labelId}
      className="flex flex-col gap-3"
    >
      <input
        type="hidden"
        name="operation"
        value={entryId ? "remove" : "add"}
      />
      {entryId ? (
        <input type="hidden" name="entryId" value={entryId} />
      ) : (
        <TextField
          id="signup-allowlist-email"
          name="email"
          type="email"
          maxLength={254}
          required
          autoCapitalize="none"
          spellCheck={false}
          label={emailLabel ?? ""}
        />
      )}
      {result ? (
        <FormAlert
          tone={result.tone}
          label={result.tone === "success" ? doneLabel : problemLabel}
        >
          <p>{result.message}</p>
        </FormAlert>
      ) : null}
      <div>
        <SubmitButton pendingLabel={pendingLabel}>{actionLabel}</SubmitButton>
      </div>
    </form>
  );
}
