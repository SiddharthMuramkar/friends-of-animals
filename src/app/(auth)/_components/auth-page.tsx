import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { Illustration } from "@/components/art/illustration";
import { FormAlert } from "@/components/form";
import { AuthCard } from "@/components/layout/auth-frame";
import { Callout } from "@/components/site/callout";
import { inlineLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { authIntentPath, signInNext } from "@/lib/sign-in-next";
import { currentActor } from "@/server/app";
import type { SignInMethods } from "@/server/identity";
import type { SignupMode } from "@/server/identity/signup-mode";

import { emailCodeAction } from "../_lib/actions";
import {
  loadPublishedSignInMethods,
  readAuthPageOptions,
} from "../_lib/sign-in-methods";
import { CodeForm } from "./code-form";
import { EmailOffCallout } from "./email-off-callout";
import { GoogleSignInButton } from "./google-sign-in-button";

type Intent = "sign-in" | "sign-up";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

function AuthMethodFallback({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden="true"
        className="h-[3.375rem] rounded-2xl border border-border bg-surface-muted"
      />
      <div
        aria-hidden="true"
        className="h-12 rounded-xl border border-border bg-surface-muted/70"
      />
      <div
        aria-hidden="true"
        className="h-12 rounded-xl border border-border bg-surface-muted/70"
      />
    </div>
  );
}

function AuthModeSwitch({
  intent,
  next,
  label,
  signInLabel,
  signUpLabel,
}: {
  intent: Intent;
  next: string | null;
  label: string;
  signInLabel: string;
  signUpLabel: string;
}) {
  const activeClass =
    "inline-flex min-h-11 min-w-0 items-center justify-center rounded-xl bg-surface px-2 py-2 text-center text-xs leading-tight font-bold wrap-anywhere text-ink shadow-[0_1px_2px_oklch(25.4%_0.009_75.2/8%)] sm:px-3 sm:text-sm dark:bg-surface-raised dark:shadow-none dark:ring-1 dark:ring-border";
  const inactiveClass =
    "inline-flex min-h-11 min-w-0 items-center justify-center rounded-xl px-2 py-2 text-center text-xs leading-tight font-semibold wrap-anywhere text-ink-muted transition-colors hover:text-ink active:bg-black/8 dark:active:bg-white/8 active:text-ink motion-safe:active:scale-[0.98] sm:px-3 sm:text-sm";
  return (
    <nav
      aria-label={label}
      className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-1 rounded-2xl border border-border bg-surface-muted p-1"
    >
      {intent === "sign-in" ? (
        <span aria-current="page" className={activeClass}>
          {signInLabel}
        </span>
      ) : (
        <SiteLink
          href={authIntentPath("sign-in", next)}
          className={inactiveClass}
        >
          {signInLabel}
        </SiteLink>
      )}
      {intent === "sign-up" ? (
        <span aria-current="page" className={activeClass}>
          {signUpLabel}
        </span>
      ) : (
        <SiteLink
          href={authIntentPath("sign-up", next)}
          className={inactiveClass}
        >
          {signUpLabel}
        </SiteLink>
      )}
    </nav>
  );
}

/** The shared passwordless auth page. */
export async function AuthPage({
  intent,
  consentField,
  searchParams,
}: {
  intent: Intent;
  consentField?: ReactNode;
  searchParams?: SearchParams;
}) {
  const t = await getTranslations("auth");
  const published = await loadPublishedSignInMethods(intent);
  const page = await getTranslations(
    intent === "sign-up" ? "auth.signUp" : "auth.signIn"
  );
  return (
    <AuthCard
      title={page("title")}
      lead={page("lead")}
      companion={
        <Illustration
          id={intent === "sign-in" ? "sticker-puppy" : "crow-envelope"}
          sizes="72px"
          decorative
        />
      }
    >
      <Suspense fallback={<AuthMethodFallback label={t("loading")} />}>
        <AuthMethod
          intent={intent}
          consentField={consentField}
          searchParams={searchParams}
          published={published}
        />
      </Suspense>
    </AuthCard>
  );
}

async function AuthMethod({
  intent,
  consentField,
  searchParams,
  published,
}: {
  intent: Intent;
  consentField?: ReactNode;
  searchParams?: SearchParams | undefined;
  published: Awaited<ReturnType<typeof loadPublishedSignInMethods>>;
}) {
  const [actor, params] = await Promise.all([currentActor(), searchParams]);
  const next = signInNext(params?.next);
  if (actor.kind === "user") redirect(next ?? APP_ROUTES.dashboard);
  const options = published ?? (await readAuthPageOptions(actor, intent));
  const t = await getTranslations("auth");
  const expired = firstParam(params?.expired) === "1";
  const authError =
    firstParam(params?.googleError) ?? firstParam(params?.error);
  const notice =
    (intent === "sign-in" && expired) || authError ? (
      <div className="flex flex-col gap-3">
        {intent === "sign-in" && expired && (
          <Callout tone="info">
            <p>{t("sessionExpired")}</p>
          </Callout>
        )}
        {authError && <GoogleSignInError error={authError} next={next} />}
      </div>
    ) : null;
  return (
    <AuthMethodView
      intent={intent}
      {...options}
      next={next}
      consentField={consentField}
      notice={notice}
    />
  );
}

export async function GoogleSignInError({
  error,
  next,
}: {
  error: string;
  next?: string | null;
}) {
  const t = await getTranslations("auth");
  let message: string;
  switch (error) {
    case "unavailable":
    case "invalid_state":
    case "provider_error":
    case "rate_limited":
    case "signup_closed":
    case "signup_not_allowed":
      message = t(`google.errors.${error}`);
      break;
    case "no_account":
      message = t("form.alerts.no_account");
      break;
    case "access_denied":
    case "cancelled":
    case "canceled":
      message = t("google.errors.cancelled");
      break;
    default:
      message = t("google.errors.generic");
      break;
  }
  const callout = await getTranslations("common.callout");
  return (
    <FormAlert tone="danger" label={callout("danger")}>
      <p>{message}</p>
      {error === "no_account" ? (
        <p className="mt-2">
          <SiteLink
            href={authIntentPath("sign-up", next ?? null)}
            className={inlineLink}
          >
            {t("form.signUpInstead")}
          </SiteLink>
        </p>
      ) : null}
    </FormAlert>
  );
}

export async function AuthMethodView({
  intent,
  methods,
  signupMode,
  next: rawNext,
  consentField,
  notice,
}: {
  intent: Intent;
  methods: SignInMethods;
  signupMode?: SignupMode | null;
  next?: string | null;
  consentField?: ReactNode;
  notice?: ReactNode;
}) {
  const next = signInNext(rawNext);
  const [t, tf, tc] = await Promise.all([
    getTranslations("auth"),
    getTranslations("auth.form"),
    getTranslations("common.callout"),
  ]);
  const modeSwitch = (
    <AuthModeSwitch
      intent={intent}
      next={next}
      label={t("switchMode")}
      signInLabel={t("signUp.otherLink")}
      signUpLabel={t("signIn.otherLink")}
    />
  );

  if (intent === "sign-up" && signupMode === "closed") {
    return (
      <div className="flex flex-col gap-5">
        {modeSwitch}
        {notice}
        <Callout tone="info">
          <p>{t("signUp.closed")}</p>
        </Callout>
      </div>
    );
  }

  const google = methods.google;
  if (!methods.email && !google) {
    return (
      <div className="flex flex-col gap-5">
        {modeSwitch}
        {notice}
        <EmailOffCallout intent={intent} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {modeSwitch}
      {notice}
      {intent === "sign-up" && signupMode === "listed" && (
        <Callout tone="info">
          <p>{t("signUp.listed")}</p>
        </Callout>
      )}
      {google && (
        <GoogleSignInButton
          intent={intent}
          label={t("google.continue")}
          pendingLabel={t("google.connecting")}
          next={next}
        />
      )}
      {google && methods.email && (
        <div className="flex items-center gap-3 text-xs font-medium text-ink-faint">
          <span aria-hidden="true" className="h-px flex-1 bg-border" />
          <span>{t("orEmail")}</span>
          <span aria-hidden="true" className="h-px flex-1 bg-border" />
        </div>
      )}
      {methods.email && (
        <CodeForm
          key={intent}
          action={emailCodeAction}
          intent={intent}
          signUpPath={authIntentPath("sign-up", next)}
          next={next ?? undefined}
          consentField={consentField}
          submitVariant="primary"
          showFirstStepProgress={!google}
          labels={{
            name: { label: tf("name.label"), hint: tf("name.hint") },
            contact: {
              label: tf("email.label"),
              hint: tf(
                intent === "sign-up" ? "email.signUpHint" : "email.hint"
              ),
            },
            code: { label: tf("code.label") },
            sendCode: tf("sendCode"),
            sending: tf("sending"),
            verify: intent === "sign-up" ? tf("signUp") : tf("signIn"),
            checking: tf("checking"),
            resend: tf("resend"),
            changeContact: tf("changeEmail"),
            signUpInstead: tf("signUpInstead"),
            problem: tc("danger"),
            done: intent === "sign-up" ? tf("signUpStatus") : tc("success"),
            progress: {
              contact: t("progress.contact"),
              code: t("progress.code"),
            },
          }}
        />
      )}
    </div>
  );
}
