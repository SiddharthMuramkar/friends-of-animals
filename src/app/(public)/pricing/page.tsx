import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteLink } from "@/components/site/site-link";

import { Section } from "@/components/site/section";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { PolicyBlock, PolicyTop } from "./_components/policy";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pricing.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.pricing.path,
  });
}

const SHORT = ["free", "noPayments", "donations"] as const;
const LINK =
  "inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:opacity-80";

// The pilot is free: no fees, payments or donations. When
// fees come back, so do the fee table and payment details.
export default async function Page() {
  const t = await getTranslations("pricing");
  return (
    <>
      <PolicyTop
        eyebrow={t("eyebrow")}
        title={t("title")}
        updated={t("updated")}
        shortTitle={t("short.title")}
        items={SHORT.map((k) => t(`short.items.${k}`))}
      />
      <Section innerClassName="[&>*]:max-w-3xl">
        <PolicyBlock id="pilot" title={t("pilot.title")}>
          <p>{t("pilot.body")}</p>
        </PolicyBlock>
        <ul className="mt-12 grid gap-1 border-t-2 border-border pt-6">
          <li>
            <SiteLink href={ROUTES.refunds.path} className={LINK}>
              {t("refundsLink")}
            </SiteLink>
          </li>
          <li>
            <SiteLink href={ROUTES.contact.path} className={LINK}>
              {t("questions")}
            </SiteLink>
          </li>
        </ul>
      </Section>
    </>
  );
}
