import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/site/heading";
import { inlineLink } from "@/components/site/link-styles";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import {
  ADMIN_REPORTS,
  ADMIN_OBJECTIVES,
  ADMIN_SOCIAL_METRICS,
  adminCompetitionReportPath,
} from "@/lib/app-routes";
import { as, currentActor } from "@/server/app";
import { AdminDenied } from "../_components/admin-denied";
import { adminCall } from "../_lib/boundary";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminReports");
  return { title: t("title"), robots: { index: false, follow: false } };
}
export default async function Page() {
  const [t, actor] = await Promise.all([
    getTranslations("adminReports"),
    currentActor(),
  ]);
  const call = await adminCall(
    () => as(actor).listReportCompetitions(),
    ADMIN_REPORTS
  );
  const access = actor.kind === "user" ? await as(actor).myAccess() : null;
  const objective = await getTranslations("objectiveReports");
  const leader = access?.grants.some(
    (g) =>
      g.scope.type === "global" &&
      ["super_admin", "staff_admin"].includes(g.role)
  );
  return (
    <Section width="wide" className="pt-10 sm:pt-14">
      <PageHeader title={t("title")} lead={t("lead")} />
      {leader ? (
        <div className="mt-6 flex flex-wrap gap-4">
          <SiteLink href={ADMIN_OBJECTIVES} className={inlineLink}>
            {objective("openObjectives")}
          </SiteLink>
          <SiteLink href={ADMIN_SOCIAL_METRICS} className={inlineLink}>
            {objective("openSocial")}
          </SiteLink>
        </div>
      ) : null}
      {!call.ok ? (
        <AdminDenied />
      ) : !call.value.length ? (
        <p className="mt-6">{t("empty")}</p>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {call.value.map((comp) => (
            <li key={comp.id} className="min-w-0">
              <SiteLink
                href={adminCompetitionReportPath(comp.code)}
                prefetch={false}
                className="flex h-full flex-col gap-2 rounded-2xl border-2 border-border bg-surface p-5 font-semibold text-link transition-colors hover:border-ink active:border-ink active:bg-surface-muted"
              >
                <span className="wrap-anywhere">{comp.name}</span>
                <span className="font-normal text-ink-muted">{comp.code}</span>
              </SiteLink>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
