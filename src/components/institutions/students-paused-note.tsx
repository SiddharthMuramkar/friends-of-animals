import { getTranslations } from "next-intl/server";

import { Callout } from "@/components/site/callout";
import { as, currentActor } from "@/server/app";

/**
 * Said before the first student is typed in, not after: until FOA switches
 * school consent on, a student can be added but no place can be confirmed.
 * Nothing while it is on.
 */
export async function StudentsPausedNote() {
  const open = await as(await currentActor()).siteCapabilities();
  if (open.schoolStudents) return null;
  const t = await getTranslations("institutionRegistration.newStudent.paused");
  return (
    <Callout tone="warning" title={t("title")}>
      <p>{t("body")}</p>
    </Callout>
  );
}
