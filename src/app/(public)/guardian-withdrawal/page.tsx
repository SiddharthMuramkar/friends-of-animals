import type { Metadata } from "next";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { buildEnv } from "@/env";
import { as, currentActor } from "@/server/app";
import { emailScopeCovers } from "@/server/ports/email-sender-for";

import { OfflineWithdrawal } from "./_components/contact-help";
import {
  GuardianWithdrawalView,
  type WithdrawnPurpose,
} from "./_components/withdrawal-view";
import { SESSION_COOKIE } from "./_lib/cookie";
import {
  loadGuardianWithdrawal,
  type GuardianWithdrawalState,
} from "./_lib/outcomes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guardianConsent.withdrawal");
  return { title: t("title"), robots: { index: false, follow: true } };
}

type Props = PageProps<"/guardian-withdrawal">;

/**
 * A guardian withdraws a school child's participation, or public display
 * consent they gave by link, with an emailed code and no account.
 * The prerendered static shell follows `RESEND_EMAIL_SCOPE` (default closed in
 * production), while `<Withdrawal>` verifies full `emailReady` (credentials +
 * scope) at runtime and falls back to FOA's contact facts when unavailable.
 */
export default async function Page({ searchParams }: Props) {
  const t = await getTranslations("guardianConsent.withdrawal");
  const build = buildEnv();
  return (
    <Section hue="teal" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader tile="teal" title={t("title")} />
      <Suspense
        fallback={
          emailScopeCovers(
            build.APP_ENV,
            build.RESEND_EMAIL_SCOPE,
            "contests"
          ) ? (
            <output className="mt-8 block min-h-svh">
              <span className="sr-only">{t("online.loading")}</span>
              <span aria-hidden="true" className="grid gap-6">
                <span className="block h-12 rounded-xl bg-surface-muted" />
                <span className="block rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6">
                  <span className="block h-6 w-2/3 rounded-lg bg-surface-muted" />
                  <span className="mt-4 block h-12 rounded-2xl bg-surface-muted" />
                  <span className="mt-4 block h-11 w-40 max-w-full rounded-full bg-surface-muted" />
                </span>
                <span className="block h-36 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6" />
              </span>
            </output>
          ) : (
            <OfflineWithdrawal />
          )
        }
      >
        <Withdrawal searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

async function loadState(): Promise<GuardianWithdrawalState> {
  try {
    const [actor, jar] = await Promise.all([currentActor(), cookies()]);
    return await loadGuardianWithdrawal(
      as(actor),
      jar.get(SESSION_COOKIE)?.value
    );
  } catch (error) {
    // Fail to the contact facts: they always work.
    unstable_rethrow(error);
    return { step: "unavailable" };
  }
}

async function Withdrawal({ searchParams }: Pick<Props, "searchParams">) {
  const [state, query] = await Promise.all([loadState(), searchParams]);
  const done: WithdrawnPurpose | undefined =
    query.done === "participation" || query.done === "public_display"
      ? query.done
      : undefined;
  return <GuardianWithdrawalView state={state} done={done} />;
}
