import { Mail, Smartphone } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { AuthCard } from "@/components/layout/auth-frame";
import { Callout } from "@/components/site/callout";
import { inlineLink } from "@/components/site/link-styles";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { authIntentPath, signInNext } from "@/lib/sign-in-next";
import { cn } from "@/lib/utils";
import { as, currentActor } from "@/server/app";
import type { SignInMethods } from "@/server/identity";

import { emailCodeAction } from "../_lib/actions";
import { phoneCodeAction } from "../_lib/phone-actions";
import { loadPublishedSignInMethods } from "../_lib/sign-in-methods";
import type { CodeChannel } from "../_lib/code-form-state";
import { CodeForm } from "./code-form";
import { EmailOffCallout } from "./email-off-callout";
import { SmsOffCallout } from "./sms-off-callout";

type Intent = "sign-in" | "sign-up";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The same page and interaction for all four passwordless auth routes. */
export async function AuthPage({
  intent,
  channel = "email",
  consentField,
  searchParams,
}: {
  intent: Intent;
  channel?: CodeChannel;
  consentField?: ReactNode;
  searchParams?: SearchParams;
}) {
  const t = await getTranslations("auth");
  // In the static shell once the server has regenerated the page, so the
  // form below needs no database (#324 round 3); null in the build's shell.
  const published = await loadPublishedSignInMethods();
  const page = await getTranslations(
    channel === "email"
      ? intent === "sign-up"
        ? "auth.signUp"
        : "auth.signIn"
      : intent === "sign-up"
        ? "authPhone.signUp"
        : "authPhone.signIn"
  );

  return (
    <AuthCard
      eyebrow={page("eyebrow")}
      title={page("title")}
      lead={page("lead")}
    >
      {/* Methods, session and return path depend on the request. */}
      <Suspense fallback={<p className="text-ink-muted">{t("loading")}</p>}>
        <AuthMethod
          intent={intent}
          channel={channel}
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
  channel,
  consentField,
  searchParams,
  published,
}: {
  intent: Intent;
  channel: CodeChannel;
  consentField?: ReactNode;
  searchParams?: SearchParams | undefined;
  published: SignInMethods | null;
}) {
  const [actor, params] = await Promise.all([currentActor(), searchParams]);
  const next = signInNext(params?.next);
  if (actor.kind === "user") redirect(next ?? APP_ROUTES.dashboard);
  // A Visitor's session check reads no database (there is no session
  // cookie), so with the shell's ways in the form streams in without one.
  const methods = published ?? (await as(actor).signInMethods());
  return (
    <AuthMethodView
      intent={intent}
      channel={channel}
      methods={methods}
      next={next}
      consentField={consentField}
    />
  );
}

/** Render only currently available forms and alternatives. */
export async function AuthMethodView({
  intent,
  channel,
  methods,
  next: rawNext,
  consentField,
}: {
  intent: Intent;
  channel: CodeChannel;
  methods: SignInMethods;
  next?: string | null;
  consentField?: ReactNode;
}) {
  const next = signInNext(rawNext);
  const [t, tf, tc, tp, page] = await Promise.all([
    getTranslations("auth"),
    getTranslations(channel === "email" ? "auth.form" : "authPhone.form"),
    getTranslations("common.callout"),
    getTranslations("authPhone"),
    getTranslations(intent === "sign-up" ? "auth.signUp" : "auth.signIn"),
  ]);
  const otherIntent = intent === "sign-up" ? "sign-in" : "sign-up";
  const available = methods[channel];
  const otherChannel = channel === "email" ? "phone" : "email";
  const nextChannel = available ? channel : otherChannel;

  if (!methods.phone && !methods.email) {
    return <EmailOffCallout intent={intent} />;
  }

  return (
    <div className="flex flex-col gap-6">
      {methods.email && methods.phone ? (
        <nav
          aria-label={t("method.label")}
          className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-muted p-1"
        >
          {(["email", "phone"] as const).map((method) => {
            const Icon = method === "email" ? Mail : Smartphone;
            return (
              <SiteLink
                key={method}
                href={authIntentPath(intent, method, next)}
                aria-current={method === channel ? "page" : undefined}
                className={cn(
                  "flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl px-2 py-1.5 text-center font-semibold",
                  method === channel
                    ? "bg-surface text-ink shadow-warm ring-1 ring-border"
                    : "text-ink-muted hover:bg-surface hover:text-ink"
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {t(`method.${method}`)}
              </SiteLink>
            );
          })}
        </nav>
      ) : null}
      {available ? (
        <CodeForm
          key={`${intent}:${channel}`}
          action={channel === "email" ? emailCodeAction : phoneCodeAction}
          channel={channel}
          intent={intent}
          signUpPath={authIntentPath("sign-up", channel, next)}
          emailPath={
            channel === "phone" && methods.email
              ? authIntentPath(intent, "email", next)
              : undefined
          }
          next={next ?? undefined}
          consentField={consentField}
          labels={{
            name: { label: tf("name.label"), hint: tf("name.hint") },
            contact: {
              label: tf(channel === "email" ? "email.label" : "phone.label"),
              hint: tf(channel === "email" ? "email.hint" : "phone.hint"),
            },
            code: { label: tf("code.label") },
            sendCode: tf("sendCode"),
            sending: tf("sending"),
            verify: intent === "sign-up" ? tf("signUp") : tf("signIn"),
            checking: tf("checking"),
            resend: tf("resend"),
            changeContact: tf(
              channel === "email" ? "changeEmail" : "changePhone"
            ),
            signUpInstead: tf("signUpInstead"),
            useEmail:
              channel === "phone" && methods.email ? tp("useEmail") : undefined,
            problem: tc("danger"),
            done: tc("success"),
            progress: {
              contact: t("progress.contact"),
              code: t("progress.code"),
            },
          }}
        />
      ) : channel === "phone" ? (
        <SmsOffCallout intent={intent} next={next} />
      ) : (
        <Callout tone="info">
          <p>{t("method.emailUnavailable")}</p>
          <SiteLink
            href={authIntentPath(intent, "phone", next)}
            className={inlineLink}
          >
            {intent === "sign-up" ? tp("option.signUp") : tp("option.signIn")}
          </SiteLink>
        </Callout>
      )}
      <p className="border-t border-border pt-5 text-center text-sm text-ink-muted">
        {page("other")}{" "}
        <SiteLink
          href={authIntentPath(otherIntent, nextChannel, next)}
          className={inlineLink}
        >
          {page("otherLink")}
        </SiteLink>
      </p>
    </div>
  );
}
