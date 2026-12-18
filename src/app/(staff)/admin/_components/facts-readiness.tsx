import { ChevronDown, TriangleAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { SiteLink } from "@/components/site/site-link";
import { getWorkspaceAccess } from "@/components/workspace/access";
import { adminCmsDocumentPath, APP_ROUTES } from "@/lib/app-routes";
import type { PlaceholderKey } from "@/lib/site";
import { decide } from "@/server/access/domain/policy";
import { POLICY } from "@/server/access/policies";
import { as } from "@/server/app";
import { DomainError } from "@/server/errors";
import { TAX_FACT_KEYS } from "@/server/modules/cms/domain/org-facts";

const LINK =
  "inline-flex min-h-11 items-center font-semibold text-link underline decoration-1 underline-offset-2 hover:text-link-hover active:text-link-hover active:decoration-3";

function isTaxFact(key: PlaceholderKey): boolean {
  return TAX_FACT_KEYS.includes(key);
}

/**
 * Tells staff which of FOA's organisation facts are still missing,
 * and where each is entered: the pages leave them out in production until
 * then, and /api/health says "incomplete". Shows nothing to anyone else,
 * or once every fact is in. Reads the session: render it in <Suspense>.
 */
export async function FactsReadiness() {
  const user = await getWorkspaceAccess();
  if (!user) return null;
  const { actor, access } = user;
  let missing: PlaceholderKey[];
  try {
    ({ missing } = await as(actor).orgFactsReadiness());
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
  if (missing.length === 0) return null;
  const [t, labels] = await Promise.all([
    getTranslations("admin.facts"),
    getTranslations("common.placeholders"),
  ]);
  const tax = missing.some(isTaxFact);
  const site = missing.some((key) => !isTaxFact(key));
  const subject = {
    kind: "user" as const,
    userId: actor.userId,
    grants: access.grants,
  };
  const canEditSite = decide(POLICY, subject, "cms.save_draft").allowed;
  const canEditTax = decide(POLICY, subject, "setting.view").allowed;
  return (
    <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
      <aside
        aria-label={t("title")}
        className="flex flex-wrap items-start gap-x-5 rounded-xl border border-warning-border bg-warning-bg px-4 py-2 text-ink"
      >
        <details className="group min-w-0 flex-1 basis-72">
          <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 rounded-lg font-semibold wrap-anywhere active:bg-black/8 dark:active:bg-white/8 active:opacity-80 [&::-webkit-details-marker]:hidden">
            <TriangleAlert
              aria-hidden="true"
              className="size-5 shrink-0 text-warning"
            />
            <span>{t("title")}</span>
            <span className="text-warning">
              {t("count", { count: missing.length })}
            </span>
            <span className="inline-flex items-center gap-1 text-sm text-ink-muted">
              {t("showMissing")}
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 group-open:rotate-180"
              />
            </span>
          </summary>
          <div className="space-y-3 pt-2 pb-3">
            <p>{t("body")}</p>
            <ul className="list-disc pl-5">
              {missing.map((key) => (
                <li key={key}>{labels(key)}</li>
              ))}
            </ul>
          </div>
        </details>
        <ul className="flex min-w-0 flex-wrap items-center gap-x-4 text-sm">
          {site ? (
            <li>
              {canEditSite ? (
                <SiteLink
                  href={adminCmsDocumentPath("site_facts")}
                  className={LINK}
                >
                  {t("siteFacts")}
                </SiteLink>
              ) : (
                <span className="text-ink-muted">{t("siteFacts")}</span>
              )}
            </li>
          ) : null}
          {tax ? (
            <li>
              {canEditTax ? (
                <SiteLink href={APP_ROUTES.adminSettings} className={LINK}>
                  {t("taxFacts")}
                </SiteLink>
              ) : (
                <span className="text-ink-muted">{t("taxFacts")}</span>
              )}
            </li>
          ) : null}
        </ul>
      </aside>
    </div>
  );
}
