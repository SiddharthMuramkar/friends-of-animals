import { CircleCheck } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { FormAlert, SubmitButton } from "@/components/form";
import { ButtonLink } from "@/components/site/button-link";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { as, currentActor } from "@/server/app";

import { GuardianRequest } from "./_components/guardian-request";
import { TeenInvitation } from "./_components/teen-invitation";
import { acceptInvitationAction } from "./_lib/actions";
import { isAcceptError } from "./_lib/accept-error";

// The token in the address is the invitation's only key: the page is never
// indexed, and the token is never logged or echoed beyond its own link. A
// token is a coordinator's invitation, a teen's own login or a
// teen's request to the guardian they named; each kind has its own
// heading, so the heading streams in with it.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("coordinators.invitation.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type Props = PageProps<"/invitations/[token]">;

export default function Page({ params, searchParams }: Props) {
  return (
    <Section hue="teal" tone="tint" width="prose" className="pt-10 sm:pt-14">
      {/* The link and the session are read per request, behind this
          boundary. */}
      <Suspense fallback={<Loading />}>
        <Invitation params={params} searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

async function Header() {
  const t = await getTranslations("coordinators.invitation");
  return <PageHeader eyebrow={t("eyebrow")} tile="teal" title={t("title")} />;
}

/** Which kind of invitation this is isn't known yet: a neutral heading. */
async function Loading() {
  const t = await getTranslations("coordinators.invitation");
  return (
    <div className="min-h-svh">
      <PageHeader eyebrow={t("eyebrow")} tile="teal" title={t("meta.title")} />
      <output className="mt-8 block">
        <span className="sr-only">{t("loading")}</span>
        <span
          aria-hidden="true"
          className="block rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6"
        >
          <span className="block h-7 w-3/4 rounded-xl bg-surface-muted" />
          <span className="mt-3 block h-5 w-full rounded-lg bg-surface-muted" />
          <span className="mt-2 block h-5 w-2/3 rounded-lg bg-surface-muted" />
          <span className="mt-5 flex flex-wrap gap-3">
            <span className="block h-11 w-32 rounded-full bg-surface-muted" />
            <span className="block h-11 w-32 rounded-full bg-surface-muted" />
          </span>
        </span>
      </output>
    </div>
  );
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

async function Invitation({
  params,
  searchParams,
}: Pick<Props, "params" | "searchParams">) {
  const [{ token }, query, actor, t, callout, format] = await Promise.all([
    params,
    searchParams,
    currentActor(),
    getTranslations("coordinators.invitation"),
    getTranslations("common.callout"),
    getFormatter(),
  ]);
  const result = await as(actor).viewInvitation({ token });
  const home = { href: ROUTES.home.path, label: t("home") };

  if (!result.ok) {
    const teen = await as(actor).viewTeenInvitation({ token });
    if (teen.ok) {
      return (
        <TeenInvitation
          token={token}
          invitation={teen.invitation}
          error={query.error}
        />
      );
    }
    const asked = await as(actor).viewGuardianRequest({ token });
    if (asked.ok) {
      return (
        <GuardianRequest
          token={token}
          request={asked.request}
          error={query.error}
        />
      );
    }
    return (
      <>
        <Header />
        <ExplainState className="mt-8" title={t("notFound.title")} back={home}>
          <p>{t("notFound.body")}</p>
        </ExplainState>
      </>
    );
  }
  const { invitation } = result;
  const institution = invitation.institutionName;
  const address = invitation.maskedIdentifier;

  if (invitation.status === "accepted") {
    return (
      <>
        <Header />
        {invitation.forYou ? (
          <div className={cn("mt-8", CARD)}>
            <h2 className="flex items-center gap-2 text-h3">
              <CircleCheck aria-hidden="true" className="size-6 shrink-0" />
              <span>{t("accepted.title")}</span>
            </h2>
            <p className="mt-3 text-ink">
              {t("accepted.body", { institution })}
            </p>
            <ButtonLink href={home.href} variant="secondary" className="mt-6">
              {home.label}
            </ButtonLink>
          </div>
        ) : (
          <ExplainState className="mt-8" title={t("used.title")} back={home}>
            <p>{t("used.body")}</p>
          </ExplainState>
        )}
      </>
    );
  }
  if (invitation.status === "expired" || invitation.status === "revoked") {
    const state = invitation.status;
    return (
      <>
        <Header />
        <ExplainState className="mt-8" title={t(`${state}.title`)} back={home}>
          <p>{t(`${state}.body`, { institution })}</p>
        </ExplainState>
      </>
    );
  }

  const error = isAcceptError(query.error) ? query.error : undefined;
  return (
    <>
      <Header />
      <div className="mt-8 flex flex-col gap-6">
        {error ? (
          <FormAlert tone="danger" label={callout("danger")}>
            <p>{t(`errors.${error}`)}</p>
          </FormAlert>
        ) : null}
        <div className={CARD}>
          <p className="text-lead font-semibold text-ink">
            {t("invitedTo", { institution })}
          </p>
          <p className="mt-3 text-ink wrap-anywhere">
            {t("sentTo", { address })}
          </p>
          <p className="mt-1 text-ink-muted">
            {t("expires", {
              date: format.dateTime(invitation.expiresAt, "longDateTime"),
            })}
          </p>

          {invitation.forYou === null ? (
            <>
              <p className="mt-5 text-ink wrap-anywhere">
                {t("signInLead", { address })}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <ButtonLink href={ROUTES.signIn.path}>{t("signIn")}</ButtonLink>
                <ButtonLink href={ROUTES.signUp.path} variant="secondary">
                  {t("signUp")}
                </ButtonLink>
              </div>
            </>
          ) : invitation.forYou ? (
            <form
              action={acceptInvitationAction.bind(null, token)}
              className="mt-5"
            >
              <SubmitButton pendingLabel={t("accepting")}>
                {t("accept")}
              </SubmitButton>
            </form>
          ) : null}
        </div>
        {invitation.forYou === false ? (
          <ExplainState
            title={t("mismatch.title")}
            back={{
              href: APP_ROUTES.accountSessions,
              label: t("mismatch.action"),
            }}
          >
            <p className="wrap-anywhere">{t("mismatch.body", { address })}</p>
          </ExplainState>
        ) : null}
      </div>
    </>
  );
}
