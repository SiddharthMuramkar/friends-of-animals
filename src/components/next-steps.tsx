import { getFormatter, getTranslations } from "next-intl/server";

import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { SectionHeading } from "@/components/site/heading";
import { SiteLink } from "@/components/site/site-link";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import { isStart, type NextStep } from "@/server/modules/next-steps";

const CARD = "min-w-0 rounded-2xl border border-border bg-surface p-5 sm:p-6";

/** "Your next step" for the signed-in person; nothing for a visitor. */
export async function NextSteps({ className }: { className?: string }) {
  const actor = await currentActor();
  if (actor.kind !== "user") return null;
  let steps: NextStep[] | null = null;
  try {
    steps = await as(actor).myNextSteps();
  } catch (error) {
    // The rest of the page doesn't depend on it.
    console.error(`myNextSteps failed: ${errorSummaryForLogs(error)}`);
  }
  return <NextStepsView steps={steps} className={className} />;
}

/**
 * One main step with its button, then the others as short lists. A new
 * account gets its choices side by side instead: none of them is due. `null`
 * is a list that couldn't be read.
 */
export async function NextStepsView({
  steps,
  className,
}: {
  steps: readonly NextStep[] | null;
  className?: string;
}) {
  const t = await getTranslations("nextSteps");
  const starts = steps?.filter(isStart) ?? [];
  const todo = steps?.filter((step) => !step.waiting && !isStart(step)) ?? [];
  const waiting = steps?.filter((step) => step.waiting) ?? [];
  const main =
    todo.shift() ?? (starts.length > 0 ? undefined : waiting.shift());
  return (
    <section
      aria-labelledby="next-step"
      className={`min-w-0 space-y-4 ${className ?? ""}`}
    >
      <SectionHeading id="next-step" title={t("title")} />
      {main ? (
        <MainStep step={main} />
      ) : starts.length === 0 ? (
        <div className={CARD}>
          {steps ? (
            <>
              <h3 className="text-h4">{t("nothing.title")}</h3>
              <p className="mt-2 text-ink">{t("nothing.text")}</p>
            </>
          ) : (
            <p className="text-ink">{t("failed")}</p>
          )}
        </div>
      ) : null}
      {starts.length > 0 ? (
        <div className={CARD}>
          <h3 className="text-h4">{t("starts")}</h3>
          <StepList steps={starts} explained />
        </div>
      ) : null}
      {todo.length > 0 ? (
        <div className={CARD}>
          <h3 className="text-h5 font-bold">{t("also")}</h3>
          <StepList steps={todo} />
        </div>
      ) : null}
      {waiting.length > 0 ? (
        <div className={CARD}>
          <h3 className="text-h5 font-bold">{t("waitingFor")}</h3>
          <StepList steps={waiting} />
        </div>
      ) : null}
    </section>
  );
}

async function MainStep({ step }: { step: NextStep }) {
  const t = await getTranslations("nextSteps");
  const action = t(`steps.${step.code}.action`);
  return (
    <div className={`${CARD} border-2 border-border-strong`}>
      <h3 className="text-h4 wrap-anywhere">{t(`steps.${step.code}.title`)}</h3>
      <p className="mt-2 max-w-prose text-ink">
        {t(`steps.${step.code}.text`)}
      </p>
      <Details step={step} className="mt-2 font-semibold text-ink" />
      {isPayment(step) ? (
        <a
          href={step.href}
          className={`${buttonStyles({ variant: "primary" })} mt-5`}
        >
          {action}
        </a>
      ) : (
        <ButtonLink
          href={step.href}
          prefetch={false}
          variant={step.waiting ? "secondary" : "primary"}
          className="mt-5"
        >
          {action}
        </ButtonLink>
      )}
    </div>
  );
}

const LINK =
  "inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 wrap-anywhere hover:text-link-hover active:text-link-hover active:decoration-3";

async function StepList({
  steps,
  explained = false,
}: {
  steps: readonly NextStep[];
  explained?: boolean;
}) {
  const t = await getTranslations("nextSteps");
  return (
    <ul className="mt-2 divide-y divide-border">
      {steps.map((step) => {
        const title = t(`steps.${step.code}.title`);
        return (
          <li key={step.code} className="min-w-0 py-2">
            {isPayment(step) ? (
              <a href={step.href} className={LINK}>
                {title}
              </a>
            ) : (
              <SiteLink href={step.href} prefetch={false} className={LINK}>
                {title}
              </SiteLink>
            )}
            {explained ? (
              <p className="text-ink-muted">{t(`steps.${step.code}.text`)}</p>
            ) : null}
            <Details step={step} className="text-ink-muted" />
          </li>
        );
      })}
    </ul>
  );
}

/** How many, and by when, for a step that has either. */
async function Details({
  step,
  className,
}: {
  step: NextStep;
  className: string;
}) {
  const [t, format] = await Promise.all([
    getTranslations("nextSteps"),
    getFormatter(),
  ]);
  const count = `steps.${step.code}.count` as Parameters<typeof t>[0];
  const words = [
    ...(step.count !== undefined && t.has(count)
      ? [t(count, { count: step.count })]
      : []),
    ...(step.dueAt
      ? [
          t(step.waiting ? "opensOn" : "lastDate", {
            date: format.dateTime(step.dueAt, "longDateTime"),
          }),
        ]
      : []),
  ];
  return words.length > 0 ? (
    <p className={className}>
      {words.map((each) => (
        <span key={each} className="block">
          {each}
        </span>
      ))}
    </p>
  ) : null;
}

/** The pay page needs a full load: its CSP and headers come with it. */
const isPayment = (step: NextStep) =>
  step.code === "pay_entry_fee" || step.code === "confirm_entry";
