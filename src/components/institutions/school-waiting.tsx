import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ExplainState } from "@/components/site/explain-state";
import { as, currentActor } from "@/server/app";
import { schoolStatusStep } from "@/server/modules/next-steps";

/**
 * What a school page shows someone who acts for no school: that theirs is
 * being checked, when that is why, else `children`. Its authorised person
 * gets their role only once FOA has verified it.
 */
export async function SchoolWaiting({ children }: { children: ReactNode }) {
  const actor = await currentActor();
  const mine =
    actor.kind === "user" ? await as(actor).getMyInstitution() : undefined;
  if (!mine?.ok || mine.institution.status !== "pending_verification") {
    return children;
  }
  const step = schoolStatusStep(mine.institution.status)!;
  const t = await getTranslations(`nextSteps.steps.${step.code}`);
  return (
    <ExplainState
      className="mt-8"
      title={t("title")}
      back={{ href: step.href, label: t("action") }}
    >
      <p>{t("text")}</p>
    </ExplainState>
  );
}
