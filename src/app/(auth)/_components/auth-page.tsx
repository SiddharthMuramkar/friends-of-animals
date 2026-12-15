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
        intent === "sign-in" ? (
          <Illustration id="sticker-puppy" sizes="64px" decorative />
        ) : undefined
      }
    >
      <Suspense fallback={<p className="text-ink-muted">{t("loading")}</p>}>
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
  return (
    <>
      {intent === "sign-in" && expired && (
        <Callout tone="info" className="mb-5">
          <p>{t("sessionExpired")}</p>
        </Callout>
      )}
      {intent === "sign-in" && authError && (
        <GoogleSignInError error={authError} next={next} />
      )}
      <AuthMethodView
        intent={intent}
        {...options}
        next={next}
        consentField={consentField}
      />
    </>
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
    <FormAlert tone="danger" label={callout("danger")} className="mb-5">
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
}: {
  intent: Intent;
  methods: SignInMethods;
  signupMode?: SignupMode | null;
  next?: string | null;
  consentField?: ReactNode;
}) {
  const google = intent === "sign-in" && methods.google;
  const next = signInNext(rawNext);
  if (intent === "sign-up" && signupMode === "closed") {
    const t = await getTranslations("auth.signUp");
    return (
      <div className="flex flex-col gap-3 text-ink-muted">
        <p>{t("closed")}</p>
        <p>
          {t("other")}{" "}
          <SiteLink
            href={authIntentPath("sign-in", next)}
            className={inlineLink}
          >
            {t("otherLink")}
          </SiteLink>
        </p>
      </div>
    );
  }
  if (!methods.email && !google) return <EmailOffCallout intent={intent} />;
  const [t, tf, tc, page] = await Promise.all([
    getTranslations("auth"),
    getTranslations("auth.form"),
    getTranslations("common.callout"),
    getTranslations(intent === "sign-up" ? "auth.signUp" : "auth.signIn"),
  ]);
  const otherIntent = intent === "sign-up" ? "sign-in" : "sign-up";
  return (
    <div className="flex flex-col gap-5">
      {google && (
        <GoogleSignInButton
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
        <>
          {intent === "sign-up" && signupMode === "listed" && (
            <p className="text-ink-muted">{t("signUp.listed")}</p>
          )}
          <CodeForm
            key={intent}
            action={emailCodeAction}
            intent={intent}
            signUpPath={authIntentPath("sign-up", next)}
            next={next ?? undefined}
            consentField={consentField}
            submitVariant={google ? "secondary" : "primary"}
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
          <p className="border-t border-border pt-5 text-center text-sm text-ink-muted">
            {page("other")}{" "}
            <SiteLink
              href={authIntentPath(otherIntent, next)}
              className={inlineLink}
            >
              {page("otherLink")}
            </SiteLink>
          </p>
        </>
      )}
    </div>
  );
}
