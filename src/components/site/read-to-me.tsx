import { getLocale, getTranslations } from "next-intl/server";

import { cn } from "@/lib/utils";

import { ReadAloud } from "./read-aloud";

/**
 * "Read to me" for the page text inside the element with this id. On a page
 * with more than one, `group` says which part each reads.
 */
export async function ReadToMe({
  targetId,
  group,
  className,
}: {
  targetId: string;
  group?: string;
  className?: string;
}) {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations("common.readAloud"),
  ]);
  // min-h-11 holds the player's row, which mounts after hydration, so the
  // text below doesn't jump.
  return (
    <div className={cn("min-h-11 print:hidden", className)} data-noread>
      <ReadAloud
        targetId={targetId}
        locale={locale}
        labels={{
          listen: t("listen"),
          pause: t("pause"),
          resume: t("resume"),
          stop: t("stop"),
          onlineVoice: t("onlineVoice"),
          group: group ?? t("group"),
        }}
      />
    </div>
  );
}
