import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { as, currentActor } from "@/server/app";
import { Section } from "@/components/site/section";
import { PageHeader } from "@/components/site/heading";
import { SurveyFeedback } from "@/components/surveys/feedback";
import { AnswerForm } from "@/components/surveys/answer-form";
import { answerAction } from "../../../(workspace)/dashboard/surveys/actions";
export async function generateMetadata() {
  const t = await getTranslations("surveys");
  return {
    title: t("answerTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}
export default async function Page(props: PageProps<"/feedback/[token]">) {
  const t = await getTranslations("surveys");
  return (
    <Section hue="teal" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader title={t("answerTitle")} />
      <Suspense
        fallback={
          <output className="mt-6 block min-h-svh">
            <span className="sr-only">{t("loading")}</span>
            <span
              aria-hidden="true"
              className="mt-6 block rounded-2xl border border-border bg-surface p-5"
            >
              <span className="block h-8 w-2/3 rounded-xl bg-surface-muted" />
              <span className="mt-3 block h-5 w-full rounded-lg bg-surface-muted" />
              <span className="mt-6 grid gap-3">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="block h-12 rounded-lg border border-border bg-surface-muted"
                  />
                ))}
              </span>
              <span className="mt-6 block h-11 w-32 rounded-full bg-surface-muted" />
            </span>
          </output>
        }
      >
        <Content {...props} />
      </Suspense>
    </Section>
  );
}
async function Content({
  params,
  searchParams,
}: PageProps<"/feedback/[token]">) {
  const [{ token }, query, t, actor] = await Promise.all([
    params,
    searchParams,
    getTranslations("surveys"),
    currentActor(),
  ]);
  const form = await as(actor).getSurveyAnswerForm({ token });
  return (
    <div className="mt-6">
      <SurveyFeedback result={query.result} />
      {form ? (
        <AnswerForm survey={form} action={answerAction.bind(null, { token })} />
      ) : (
        query.result !== "complete" && <p>{t("unavailable")}</p>
      )}
    </div>
  );
}
