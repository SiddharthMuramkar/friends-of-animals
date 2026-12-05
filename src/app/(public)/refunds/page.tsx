import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteLink } from "@/components/site/site-link";

import { LegalReviewLine } from "@/components/legal/review-line";
import { ButtonLink } from "@/components/site/button-link";
import { ContactFact } from "@/components/site/contact-fact";
import { Section } from "@/components/site/section";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { WithOrgFacts } from "@/components/site/with-org-facts";
import { isFactShown } from "@/lib/site";

import { PolicyBlock, PolicyTop } from "../pricing/_components/policy";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("refunds.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.refunds.path,
  });
}

// The pilot is free (#370): no fees, so there is nothing to refund. For
// donations (#503) the page says only what the code does (a gift paid from
// outside India is refunded in full); the rest of the donation and fee
// refund rules wait for words FOA's lawyer has reviewed.
const SHORT = ["free", "donations", "ask"] as const;

export default async function Page() {
  const t = await getTranslations("refunds");
  return (
    <>
      <PolicyTop
        eyebrow={t("eyebrow")}
        title={t("title")}
        updated={t("updated")}
        shortTitle={t("short.title")}
        items={SHORT.map((k) => t(`short.items.${k}`))}
        status={<LegalReviewLine page="refunds" />}
      />
      <Section innerClassName="[&>*]:max-w-3xl">
        <div className="grid grid-cols-1 gap-12">
          <PolicyBlock id="pilot" title={t("pilot.title")}>
            <p>{t("pilot.body")}</p>
          </PolicyBlock>
          <section
            aria-labelledby="ask"
            className="rounded-3xl border-2 border-border bg-surface px-4 py-6 shadow-warm sm:p-8"
          >
            <h2 id="ask" className="text-h3">
              {t("ask.title")}
            </h2>
            <p className="mt-3">{t("ask.body")}</p>
            <WithOrgFacts>
              {({ email }) =>
                isFactShown(email) ? (
                  <p className="mt-4 flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{t("ask.email")}</span>
                    <ContactFact kind="email" fact={email} />
                  </p>
                ) : null
              }
            </WithOrgFacts>
            <ButtonLink href={ROUTES.contact.path} className="mt-6">
              {t("ask.link")}
            </ButtonLink>
          </section>
        </div>
        <p className="mt-10">
          <SiteLink
            href={ROUTES.pricing.path}
            className="inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover"
          >
            {t("pricingLink")}
          </SiteLink>
        </p>
      </Section>
    </>
  );
}
