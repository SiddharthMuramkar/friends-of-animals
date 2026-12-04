import type { Metadata } from "next";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { buildEnv } from "@/env";
import { as, currentActor } from "@/server/app";
import { emailSenderReady } from "@/server/ports/email-sender-for";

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
 * consent they gave by link, with an emailed code and no account (#408).
 * Where codes can't be emailed (production until #388) it shows FOA's
 * contact facts, as the static shell does there.
 */
export default async function Page({ searchParams }: Props) {
  const t = await getTranslations("guardianConsent.withdrawal");
  return (
    <Section hue="teal" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader tile="teal" title={t("title")} />
      <Suspense
        fallback={
          emailSenderReady(buildEnv().APP_ENV) ? (
            <p className="mt-8 text-ink-muted">{t("online.loading")}</p>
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
