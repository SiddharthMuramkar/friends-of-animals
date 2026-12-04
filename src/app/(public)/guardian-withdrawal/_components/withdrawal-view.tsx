import { getFormatter, getTranslations } from "next-intl/server";

import { FormAlert } from "@/components/form/form-alert";
import { SubmitButton } from "@/components/form/submit-button";
import { messages } from "@/i18n/messages";

import { finishAction } from "../_lib/actions";
import type { GuardianWithdrawalState } from "../_lib/outcomes";
import { GuardianCodeForms } from "./code-forms";
import { ContactHelp, OfflineWithdrawal } from "./contact-help";
import { WithdrawChildForm, type WithdrawChoice } from "./withdraw-forms";

export type WithdrawnPurpose = WithdrawChoice["purpose"];

const BOX =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

/**
 * The guardian withdrawal page's body (#408), for its step: FOA contact
 * facts where codes can't be emailed, the code forms, or, once verified,
 * the children recorded under that address by first name and school only.
 */
export async function GuardianWithdrawalView({
  state,
  done,
}: {
  state: GuardianWithdrawalState;
  /** What the last withdrawal withdrew, to confirm it. */
  done?: WithdrawnPurpose;
}) {
  if (state.step === "unavailable") return <OfflineWithdrawal />;
  const [t, callout] = await Promise.all([
    getTranslations("guardianConsent.withdrawal.online"),
    getTranslations("common.callout"),
  ]);
  const problem = callout("danger");

  if (state.step === "request") {
    const words = messages.guardianConsent.withdrawal.online;
    return (
      <div className="mt-8 grid gap-6">
        <p>{t("intro")}</p>
        <div className={`${BOX} flex flex-col gap-4`}>
          <p className="font-semibold text-ink">{t("emailStep")}</p>
          <GuardianCodeForms
            labels={{
              email: words.email,
              emailHint: words.emailHint,
              sendCode: words.sendCode,
              resendCode: words.resendCode,
              sending: words.sending,
              code: words.code,
              codeHint: words.codeHint,
              verify: words.verify,
              verifying: words.verifying,
              otherEmail: words.otherEmail,
              problem,
              done: callout("success"),
            }}
          />
        </div>
        <div className="grid gap-4">
          <p>{t("phoneOnly")}</p>
          <ContactHelp />
        </div>
      </div>
    );
  }

  const format = await getFormatter();
  return (
    <div className="mt-8 grid gap-6">
      {done ? (
        <FormAlert tone="success" label={callout("success")}>
          <p>{t(`verified.done.${done}`)}</p>
        </FormAlert>
      ) : null}
      {state.children.length === 0 ? (
        <section aria-labelledby="none-title" className={`${BOX} grid gap-4`}>
          <h2 id="none-title" className="text-h3">
            {t("verified.none.title")}
          </h2>
          <p>{t("verified.none.body")}</p>
          <ContactHelp />
        </section>
      ) : (
        <>
          <p>
            {t.rich("verified.lead", {
              deadline: (chunks) => (
                <time dateTime={state.expiresAt.toISOString()}>{chunks}</time>
              ),
              expiresAt: format.dateTime(state.expiresAt, "longDateTime"),
            })}
          </p>
          <ul className="grid gap-4">
            {state.children.map((child) => {
              const name = child.firstName;
              const school = child.schoolName;
              const choices: WithdrawChoice[] = [];
              if (child.participation) {
                choices.push({
                  purpose: "participation",
                  label: t("verified.participation", { name }),
                  hint: t("verified.participationHint", { name, school }),
                });
              }
              if (child.publicDisplay) {
                choices.push({
                  purpose: "public_display",
                  label: t("verified.publicDisplay", { name }),
                  hint: t("verified.publicDisplayHint", { name }),
                });
              }
              return (
                <li key={child.childId} className={`${BOX} grid gap-3`}>
                  <h2 className="text-h3 wrap-anywhere">{name}</h2>
                  <p className="text-ink-muted wrap-anywhere">{school}</p>
                  {choices.length > 0 ? (
                    <WithdrawChildForm
                      childId={child.childId}
                      choices={choices}
                      labels={{
                        withdrawing: t("verified.withdrawing"),
                        problem,
                      }}
                    />
                  ) : (
                    <p>{t("verified.nothingOpen", { name })}</p>
                  )}
                </li>
              );
            })}
          </ul>
          <p>{t("phoneOnly")}</p>
        </>
      )}
      <form action={finishAction}>
        <SubmitButton variant="secondary" pendingLabel={t("verified.finish")}>
          {t("verified.finish")}
        </SubmitButton>
      </form>
    </div>
  );
}
