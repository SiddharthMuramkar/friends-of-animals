import { getTranslations } from "next-intl/server";
import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";

import { CONTACT_LINK } from "@/components/site/contact-fact";
import { Live } from "@/components/site/live";
import { contactHref } from "@/lib/contact";
import { productionDeps } from "@/server/deps";

const CALL = `${CONTACT_LINK} font-semibold`;

const call = (number: string) => (chunks: ReactNode) => (
  <a href={contactHref("phone", number)} className={CALL}>
    {chunks}
  </a>
);

async function loadSafeguardingEmail() {
  try {
    return await productionDeps().settings.get("safeguarding.publicEmail");
  } catch (error) {
    unstable_rethrow(error);
    return "";
  }
}

/**
 * Where to get help when a report can't be sent (#116): Childline, 112 and
 * the separately confirmed safeguarding address. The helplines always show.
 */
export async function HelpContacts() {
  const t = await getTranslations("safeguardingReport.help");
  return (
    <div>
      <p className="font-semibold">{t("title")}</p>
      <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
        <li>{t.rich("childline", { childline: call("1098") })}</li>
        <li>{t.rich("emergency", { emergency: call("112") })}</li>
        <Live fallback="" load={loadSafeguardingEmail}>
          {(email) =>
            email ? (
              <li>
                {t("email")}{" "}
                <a className={CONTACT_LINK} href={contactHref("email", email)}>
                  {email}
                </a>
              </li>
            ) : null
          }
        </Live>
      </ul>
    </div>
  );
}
