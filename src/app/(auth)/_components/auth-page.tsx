import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { FormAlert } from "@/components/form";
import { AuthCard } from "@/components/layout/auth-frame";
import { buttonStyles } from "@/components/site/button-styles";
import { inlineLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { authIntentPath, signInNext } from "@/lib/sign-in-next";
import { as, currentActor } from "@/server/app";
import type { SignInMethods } from "@/server/identity";

import { emailCodeAction } from "../_lib/actions";
import { loadPublishedSignInMethods } from "../_lib/sign-in-methods";
import { CodeForm } from "./code-form";
import { EmailOffCallout } from "./email-off-callout";

type Intent = "sign-in" | "sign-up";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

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
  const published = await loadPublishedSignInMethods();
  const page = await getTranslations(
    intent === "sign-up" ? "auth.signUp" : "auth.signIn"
  );
  return (
    <AuthCard
      eyebrow={page("eyebrow")}
      title={page("title")}
      lead={page("lead")}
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
  published: SignInMethods | null;
}) {
  const [actor, params] = await Promise.all([currentActor(), searchParams]);
  const next = signInNext(params?.next);
  if (actor.kind === "user") redirect(next ?? APP_ROUTES.dashboard);
  const methods = published ?? (await as(actor).signInMethods());
  const t = await getTranslations("auth");
  return (
    <>
      {intent === "sign-in" && params?.expired === "1" && (
        <output className="mb-4 block text-ink-muted">
          {t("sessionExpired")}
        </output>
      )}
      {intent === "sign-in" && typeof params?.googleError === "string" && (
        <GoogleSignInError error={params.googleError} />
      )}
      <AuthMethodView
        intent={intent}
        methods={methods}
        next={next}
        consentField={consentField}
      />
    </>
  );
}

async function GoogleSignInError({ error }: { error: string }) {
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
    default:
      return null;
  }
  const callout = await getTranslations("common.callout");
  return (
    <FormAlert tone="danger" label={callout("danger")} className="mb-5">
      <p>{message}</p>
    </FormAlert>
  );
}

export async function AuthMethodView({
  intent,
  methods,
  next: rawNext,
  consentField,
}: {
  intent: Intent;
  methods: SignInMethods;
  next?: string | null;
  consentField?: ReactNode;
}) {
  const google = intent === "sign-in" && methods.google;
  if (!methods.email && !google) return <EmailOffCallout intent={intent} />;
  const next = signInNext(rawNext);
  const [t, tf, tc, page] = await Promise.all([
    getTranslations("auth"),
    getTranslations("auth.form"),
    getTranslations("common.callout"),
    getTranslations(intent === "sign-up" ? "auth.signUp" : "auth.signIn"),
  ]);
  const otherIntent = intent === "sign-up" ? "sign-in" : "sign-up";
  return (
    <div className="flex flex-col gap-6">
      {google && (
        <a
          href={
            next
              ? `/sign-in/google?next=${encodeURIComponent(next)}`
              : "/sign-in/google"
          }
          className={buttonStyles({
            variant: methods.email ? "secondary" : "primary",
          })}
        >
          {t("google.continue")}
        </a>
      )}
      {methods.email && (
        <>
          <CodeForm
            key={intent}
            action={emailCodeAction}
            intent={intent}
            signUpPath={authIntentPath("sign-up", next)}
            next={next ?? undefined}
            consentField={consentField}
            labels={{
              name: { label: tf("name.label"), hint: tf("name.hint") },
              contact: { label: tf("email.label"), hint: tf("email.hint") },
              code: { label: tf("code.label") },
              sendCode: tf("sendCode"),
              sending: tf("sending"),
              verify: intent === "sign-up" ? tf("signUp") : tf("signIn"),
              checking: tf("checking"),
              resend: tf("resend"),
              changeContact: tf("changeEmail"),
              signUpInstead: tf("signUpInstead"),
              problem: tc("danger"),
              done: tc("success"),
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
