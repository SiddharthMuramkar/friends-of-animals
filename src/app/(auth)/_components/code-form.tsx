"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";

import { FormAlert } from "@/components/form/form-alert";
import { SubmitButton } from "@/components/form/submit-button";
import { TextField } from "@/components/form/text-field";
import { buttonStyles } from "@/components/site/button-styles";
import { inlineLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { ROUTES } from "@/lib/routes";

import {
  NEEDS_US,
  START_VIEW,
  type CodeFormView,
} from "../_lib/code-form-state";

export type CodeFormLabels = {
  name: { label: string; hint: string };
  /** The email address field. */
  contact: { label: string; hint: string };
  code: { label: string };
  progress: { contact: string; code: string };
  sendCode: string;
  sending: string;
  verify: string;
  checking: string;
  resend: string;
  changeContact: string;
  signUpInstead: string;
  contactUs: string;
  /** common.callout words: meaning never by colour alone. */
  problem: string;
  done: string;
};

const humanProof = () => import("../_lib/human-proof");

function warm() {
  // If it can't load now, sending the form tries again.
  humanProof().then(
    ({ warmProof }) => warmProof(),
    () => undefined
  );
}

/** The address someone had no account with, for the form that makes one. */
let carriedEmail = "";

/**
 * Sign up or sign in by a code, in two steps on one form: the email
 * address (and, to sign up, a name), then the code we
 * send. Every message comes translated from `action`; static words come
 * in `labels`. To sign up by email, `consentField` (the optional messages
 * consent box, from the server) shows on the first step, and the code
 * step sends on what was ticked.
 *
 * Asking for a code also sends the human check's proof, solved in the
 * background from the first focus (../_lib/human-proof.ts).
 */
export function CodeForm({
  action,
  intent,
  labels,
  signUpPath,
  consentField,
  next,
  submitVariant = "primary",
  showFirstStepProgress = true,
}: {
  action: (previous: CodeFormView, formData: FormData) => Promise<CodeFormView>;
  intent: "sign-up" | "sign-in";
  labels: CodeFormLabels;
  /** Where "Create account" goes when the address has none. */
  signUpPath: string;
  /** By email, to sign up: the optional messages consent box.*/
  consentField?: ReactNode;
  next?: string | undefined;
  submitVariant?: "primary" | "secondary";
  showFirstStepProgress?: boolean;
}) {
  const [view, formAction, running] = useActionState(action, START_VIEW);
  const [asking, startAsking] = useTransition();
  const [carried] = useState(() => (intent === "sign-up" ? carriedEmail : ""));
  const busy = running || asking;

  // The other buttons, and every button without JavaScript, post the form
  // to its action as they are.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const { submitter } = event.nativeEvent as SubmitEvent;
    const step =
      submitter instanceof HTMLButtonElement ? submitter.value : view.step;
    if (step !== "contact") return;
    event.preventDefault();
    if (busy) return;
    const formData = new FormData(event.currentTarget);
    formData.set("step", step);
    startAsking(async () => {
      try {
        const proof = await (await humanProof()).takeProof();
        formData.set("humanCheckToken", proof.token);
        formData.set("humanCheckNonce", String(proof.nonce));
      } catch {
        // Without a proof the server answers "human check failed", which
        // asks the visitor to press the button again.
      }
      startTransition(() => formAction(formData));
    });
  }
  const { text } = view;
  const formRef = useRef<HTMLFormElement>(null);
  const previousView = useRef(view);

  // Start solving when someone reaches the form, not on every page view.
  const askingForAddress = view.step === "contact";
  useEffect(() => {
    const form = formRef.current;
    if (!form || !askingForAddress) return;
    form.addEventListener("focusin", warm);
    return () => form.removeEventListener("focusin", warm);
  }, [askingForAddress]);

  // Pressed before this hydrated, on a slow phone say, the form went without
  // a proof and came back refused. Press the button again, once, for them.
  const [sentTooEarly] = useState(view.alert === "human_check_failed");
  const sentAgain = useRef(false);
  useEffect(() => {
    if (!sentTooEarly || sentAgain.current) return;
    sentAgain.current = true;
    formRef.current
      ?.querySelector<HTMLButtonElement>('button[value="contact"]')
      ?.click();
  }, [sentTooEarly]);

  // A server response either reveals the next input or reports a problem.
  // Move focus to its first invalid field or alert; never steal focus on
  // the initial page render.
  useEffect(() => {
    const previous = previousView.current;
    if (previous === view) return;
    previousView.current = view;
    // The fields are checked before the proof is spent. The code step gets
    // another only when it is asked for a new code.
    void humanProof().then(
      ({ proofSent }) =>
        proofSent({
          mistyped: view.fieldErrors !== undefined,
          again: view.step === "contact",
        }),
      () => undefined
    );
    const form = formRef.current;
    if (!form) return;
    const problem =
      form.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.querySelector<HTMLElement>('[role="alert"]');
    if (problem) {
      problem.focus();
      return;
    }
    if (previous.step === view.step && !view.sent) return;
    const field =
      view.step === "code" ? "code" : intent === "sign-up" ? "name" : "email";
    form.querySelector<HTMLInputElement>(`#${field}`)?.focus();
  }, [view, intent]);
  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-5"
    >
      <input type="hidden" name="intent" value={intent} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <input type="hidden" name="from" value={view.step} />

      {showFirstStepProgress || view.step === "code" ? (
        <div>
          <p className="inline-flex items-center rounded-full border border-border bg-surface-muted px-3 py-1 text-xs font-semibold text-ink-muted">
            {labels.progress[view.step]}
          </p>
        </div>
      ) : null}

      {text.alert ? (
        <FormAlert tone="danger" label={labels.problem} tabIndex={-1}>
          <p>{text.alert}</p>
          {view.alert === "no_account" ? (
            <p>
              <SiteLink
                href={signUpPath}
                className={buttonStyles()}
                onClick={() => {
                  carriedEmail = view.contact;
                }}
              >
                {labels.signUpInstead}
              </SiteLink>
            </p>
          ) : null}
          {view.alert && NEEDS_US.includes(view.alert) ? (
            <p>
              <SiteLink href={ROUTES.contact.path} className={inlineLink}>
                {labels.contactUs}
              </SiteLink>
            </p>
          ) : null}
        </FormAlert>
      ) : text.sent ? (
        <FormAlert tone="success" label={labels.done}>
          <p>{text.sent}</p>
        </FormAlert>
      ) : null}

      {view.step === "contact" ? (
        <>
          {intent === "sign-up" ? (
            <TextField
              id="name"
              name="name"
              autoComplete="name"
              enterKeyHint="next"
              required
              maxLength={100}
              defaultValue={view.name}
              label={labels.name.label}
              hint={labels.name.hint}
              error={text.errors.name}
            />
          ) : null}
          <TextField
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            maxLength={254}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
            defaultValue={view.contact || carried}
            label={labels.contact.label}
            hint={labels.contact.hint}
            error={text.errors.contact}
          />
          {intent === "sign-up" ? consentField : null}
          <div>
            <SubmitButton
              name="step"
              value="contact"
              pending={busy}
              variant={submitVariant}
              pendingLabel={labels.sending}
              className="w-full px-[min(1.25rem,5vw)]"
            >
              {asking ? labels.sending : labels.sendCode}
            </SubmitButton>
          </div>
        </>
      ) : (
        <>
          <input type="hidden" name="email" value={view.contact} />
          <input type="hidden" name="name" value={view.name} />
          {view.messagesConsent ? (
            <input
              type="hidden"
              name="messagesConsent"
              value={view.messagesConsent}
            />
          ) : null}
          <TextField
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            enterKeyHint="done"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            label={labels.code.label}
            hint={text.codeHint}
            error={
              text.errors.code ?? (view.name ? undefined : text.errors.name)
            }
            inputClassName="ps-[calc(0.875rem+0.3em)] text-center font-mono text-2xl font-bold tracking-[0.3em] tabular-nums"
          />
          <div className="flex flex-col gap-4">
            <SubmitButton
              name="step"
              value="code"
              pending={busy}
              pendingLabel={labels.checking}
              className="w-full"
            >
              {labels.verify}
            </SubmitButton>
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-border pt-4">
              <SubmitButton
                name="step"
                value="contact"
                pending={busy}
                variant="quiet"
                pendingLabel={labels.sending}
              >
                {asking ? labels.sending : labels.resend}
              </SubmitButton>
              <SubmitButton
                name="step"
                value="restart"
                pending={busy}
                variant="quiet"
                pendingLabel={labels.changeContact}
              >
                {labels.changeContact}
              </SubmitButton>
            </div>
          </div>
        </>
      )}
    </form>
  );
}
