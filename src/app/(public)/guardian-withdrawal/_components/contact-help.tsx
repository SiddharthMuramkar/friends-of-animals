import { getTranslations } from "next-intl/server";

import { ContactFact } from "@/components/site/contact-fact";
import { WithOrgFacts } from "@/components/site/with-org-facts";

/** Offer the school and any published FOA contact channels. */
export async function ContactHelp() {
  const t = await getTranslations("guardianConsent.withdrawal");
  return (
    <div className="grid gap-4">
      <p>{t("school")}</p>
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
    </div>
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
      <p>{t("unavailable")}</p>
      <p>{t("privacy")}</p>
      <ContactHelp />
    </div>
  );
}
