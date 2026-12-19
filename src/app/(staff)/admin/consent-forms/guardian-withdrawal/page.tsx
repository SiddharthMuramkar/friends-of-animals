import type { Metadata } from "next";
import { getMessages, getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import type { Messages } from "@/i18n/messages";
import { APP_ROUTES } from "@/lib/app-routes";

import { WithdrawalForm } from "./withdrawal-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminConsentForms.guardianWithdrawal");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function Page() {
  const [messages, t, callout] = await Promise.all([
    getMessages(),
    getTranslations("adminConsentForms"),
    getTranslations("common.callout"),
  ]);
  const { guardianWithdrawal: labels } = (messages as Messages)
    .adminConsentForms;

  return (
    <Section hue="neutral" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <SiteLink
        href={APP_ROUTES.adminConsentForms}
        className="mb-4 inline-flex min-h-11 items-center text-link underline underline-offset-4 active:text-link-hover active:decoration-3"
      >
        {t("back")}
      </SiteLink>
      <PageHeader tile="blue" title={labels.title} />
      <WithdrawalForm
        labels={labels}
        problem={callout("danger")}
        success={callout("success")}
      />
    </Section>
  );
}
