import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ContactFact } from "@/components/site/contact-fact";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { WithOrgFacts } from "@/components/site/with-org-facts";
import { ROUTES } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guardianConsent.withdrawal");
  return { title: t("title"), robots: { index: false, follow: true } };
}

export default async function Page() {
  const t = await getTranslations("guardianConsent.withdrawal");
  return (
    <Section hue="teal" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader tile="teal" title={t("title")} />
      <div className="mt-8 grid gap-4">
        <p>{t("intro")}</p>
        <p>{t("school")}</p>
        <p>{t("privacy")}</p>
        <WithOrgFacts>
          {({ email, phone }) => (
            <>
              {typeof phone === "string" ? (
                <p>
                  {t("phone")} <ContactFact kind="phone" fact={phone} />
                </p>
              ) : null}
              {typeof email === "string" ? (
                <p>
                  {t("email")} <ContactFact kind="email" fact={email} />
                </p>
              ) : null}
            </>
          )}
        </WithOrgFacts>
        <p>
          <SiteLink
            href={ROUTES.contact.path}
            className="text-link underline underline-offset-4"
          >
            {t("contact")}
          </SiteLink>
        </p>
      </div>
    </Section>
  );
}
