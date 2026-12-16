"use client";
import { useActionState, useEffect, useRef } from "react";
import { SubmitButton, TextField } from "@/components/form";
import { startMonthlyAction } from "../_lib/actions";
type Labels = {
  title: string;
  amount: string;
  amountHelp: string;
  pan: string;
  panHelp: string;
  adult: string;
  indian: string;
  wall: string;
  submit: string;
  submitting: string;
};
export function StartForm({
  labels,
  has80G,
}: {
  labels: Labels;
  has80G: boolean;
}) {
  const [state, action] = useActionState(startMonthlyAction, {});
  const panRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.panError) panRef.current?.focus();
    else if (state.error) errorRef.current?.focus();
  }, [state]);
  return (
    <form
      action={action}
      className="space-y-4 rounded-3xl border-2 border-border bg-surface p-6"
    >
      <h2 className="text-h3">{labels.title}</h2>
      <label className="block font-semibold" htmlFor="monthly-amount">
        {labels.amount}
      </label>
      <p id="monthly-amount-hint" className="text-sm text-ink-muted">
        {labels.amountHelp}
      </p>
      {/* Whole-rupee range (₹100–₹15,000): keep native range checks alongside the numeric keyboard hint; no autocomplete applies. */}
      <input
        id="monthly-amount"
        name="amount"
        type="number"
        inputMode="numeric"
        min={100}
        max={15000}
        step={1}
        autoComplete="off"
        defaultValue={1000}
        required
        aria-describedby="monthly-amount-hint"
        className="w-full rounded-xl border-2 border-border-strong bg-surface px-4 py-3 text-ink"
      />
      {has80G || state.panError ? (
        <TextField
          id="monthly-pan"
          ref={panRef}
          name="pan"
          label={labels.pan}
          hint={labels.panHelp}
          required
          minLength={10}
          maxLength={10}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          error={state.panError}
        />
      ) : null}
      <label
        htmlFor="monthly-adult"
        className="flex items-start gap-3 pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <input
          id="monthly-adult"
          type="checkbox"
          name="adult"
          required
          className="size-5 shrink-0"
        />
        {labels.adult}
      </label>
      <label
        htmlFor="monthly-indian"
        className="flex items-start gap-3 pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <input
          id="monthly-indian"
          type="checkbox"
          name="indian"
          required
          className="size-5 shrink-0"
        />
        {labels.indian}
      </label>
      <label
        htmlFor="monthly-wall"
        className="flex items-start gap-3 pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <input
          id="monthly-wall"
          type="checkbox"
          name="wall"
          className="size-5 shrink-0"
        />
        {labels.wall}
      </label>
      {state.error && (
        <p
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="text-ink font-semibold"
        >
          {state.error}
        </p>
      )}
      <SubmitButton pendingLabel={labels.submitting}>
        {labels.submit}
      </SubmitButton>
    </form>
  );
}
