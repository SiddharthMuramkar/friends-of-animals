"use client";

import {
  type FormEvent,
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";

import { FormAlert } from "@/components/form/form-alert";
import { SubmitButton } from "@/components/form/submit-button";
import { TextField } from "@/components/form/text-field";
import { buttonStyles } from "@/components/site/button-styles";
import { issueChallengeAction } from "@/app/(public)/contact/_lib/actions";
import { EMPTY } from "@/app/(public)/contact/_lib/form-state";
import { proofKeeper } from "@/app/(public)/contact/_lib/proof-keeper";
import type { Messages } from "@/i18n/messages";
import { solveProofOfWork } from "@/lib/proof-of-work";

import { requestCodeAction, verifyCodeAction } from "../_lib/actions";
import type { RequestView } from "../_lib/outcomes";

type Online = Messages["guardianConsent"]["withdrawal"]["online"];

export type CodeFormLabels = Pick<
  Online,
  | "email"
  | "emailHint"
  | "sendCode"
  | "resendCode"
  | "sending"
  | "code"
  | "codeHint"
  | "verify"
  | "verifying"
  | "otherEmail"
> & {
  /** common.callout words: meaning never by colour alone. */
  problem: string;
  done: string;
};

const START: RequestView = { step: "email", email: "", keepsProof: true };

/**
 * Asks for a code, then takes it. The human check is solved in the
 * background from the first focus (contact/_lib/proof-keeper.ts); the
 * address entered goes with the code, so nothing about it is stored here.
 */
export function GuardianCodeForms({ labels }: { labels: CodeFormLabels }) {
  // A new key starts again from the email step.
  const [round, setRound] = useState(0);
  return (
    <CodeFormsRound
      key={round}
      labels={labels}
      onOtherEmail={() => setRound((n) => n + 1)}
    />
  );
}

function CodeFormsRound({
  labels,
  onOtherEmail,
}: {
  labels: CodeFormLabels;
  onOtherEmail: () => void;
}) {
  const [keeper] = useState(() =>
    proofKeeper({
      fetchChallenge: issueChallengeAction,
      solve: solveProofOfWork,
      now: () => performance.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
  );

  async function send(previous: RequestView, formData: FormData) {
    try {
      const proof = await keeper.forSend();
      formData.set("humanCheckToken", proof.token);
      formData.set("humanCheckNonce", String(proof.nonce));
    } catch {
      // Without a proof the server answers "human check failed", which
      // asks the guardian to press Send again.
    }
    const next = await requestCodeAction(previous, formData);
    keeper.afterSend({
      step: "form",
      entered: EMPTY,
      alert: next.keepsProof ? undefined : "failed",
    });
    return next;
  }
  const [view, requestAction, sending] = useActionState(send, START);

  // Sent from the submit event, not a form `action`: React renders a
  // client action as a javascript: URL, which the CSP blocks.
  function onRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const formData = new FormData(event.currentTarget);
    startTransition(() => requestAction(formData));
  }

  const requestForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = requestForm.current;
    if (!form) return;
    const warm = () => void keeper.warm();
    form.addEventListener("focusin", warm);
    return () => form.removeEventListener("focusin", warm);
  }, [keeper]);

  const notice = view.message ? (
    <FormAlert
      tone={view.error ? "danger" : "success"}
      label={view.error ? labels.problem : labels.done}
    >
      <p className="wrap-anywhere">{view.message}</p>
    </FormAlert>
  ) : null;

  if (view.step === "code") {
    return (
      <div className="flex flex-col items-start gap-5">
        {notice}
        <VerifyForm email={view.email} labels={labels} />
        <form
          method="post"
          onSubmit={onRequest}
          ref={requestForm}
          className="flex flex-wrap gap-3"
        >
          <input type="hidden" name="email" value={view.email} />
          <SubmitButton
            pending={sending}
            pendingLabel={labels.sending}
            variant="secondary"
          >
            {labels.resendCode}
          </SubmitButton>
          <button
            type="button"
            onClick={onOtherEmail}
            className={buttonStyles({ variant: "secondary" })}
          >
            {labels.otherEmail}
          </button>
        </form>
      </div>
    );
  }

  return (
    // Pressed before the island hydrates, it posts to this page and sends
    // nothing; a POST keeps the address out of the URL and logs.
    <form
      method="post"
      onSubmit={onRequest}
      ref={requestForm}
      noValidate
      className="flex flex-col items-start gap-4"
    >
      {notice}
      <TextField
        id="guardian-withdrawal-email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        spellCheck={false}
        required
        maxLength={254}
        defaultValue={view.email}
        label={labels.email}
        hint={labels.emailHint}
      />
      <SubmitButton pending={sending} pendingLabel={labels.sending}>
        {labels.sendCode}
      </SubmitButton>
    </form>
  );
}

function VerifyForm({
  email,
  labels,
}: {
  email: string;
  labels: CodeFormLabels;
}) {
  const codeField = useRef<HTMLInputElement>(null);
  const [state, action] = useActionState(verifyCodeAction, null);
  useEffect(() => {
    if (state) codeField.current?.focus();
  }, [state]);
  return (
    <form
      action={action}
      aria-label={labels.verify}
      className="flex flex-col items-start gap-4"
    >
      <input type="hidden" name="email" value={email} />
      <TextField
        ref={codeField}
        id="guardian-withdrawal-code"
        name="code"
        label={labels.code}
        hint={labels.codeHint}
        error={state?.message}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoCorrect="off"
        spellCheck={false}
        pattern="[0-9]{6}"
        maxLength={6}
        required
      />
      <SubmitButton pendingLabel={labels.verifying}>
        {labels.verify}
      </SubmitButton>
    </form>
  );
}
