import { getTranslations } from "next-intl/server";

import { ContactFact } from "@/components/site/contact-fact";
import { SiteLink } from "@/components/site/site-link";
import { WithOrgFacts } from "@/components/site/with-org-facts";
import { ROUTES } from "@/lib/routes";

/** FOA's phone and email, and a link to the other ways to reach it. */
export async function ContactHelp() {
  const t = await getTranslations("guardianConsent.withdrawal");
  return (
    <>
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
    </>
  );
}

/**
 * The page where codes can't be emailed (production until #388): how to
 * ask FOA or the school for help instead.
 */
export async function OfflineWithdrawal() {
  const t = await getTranslations("guardianConsent.withdrawal");
  return (
    <div className="mt-8 grid gap-4">
      <p>{t("intro")}</p>
      <p>{t("school")}</p>
      <p>{t("privacy")}</p>
      <ContactHelp />
    </div>
  );
}
