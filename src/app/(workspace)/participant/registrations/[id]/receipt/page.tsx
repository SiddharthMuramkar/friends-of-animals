import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";

import { PrintButton } from "@/app/(public)/receipts/[token]/_components/print-button";
import { ButtonLink } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { formatPaise } from "@/server/modules/payments/domain/money-format";
import type { RegistrationStatus } from "@/server/modules/registration";

// A solo registration's payment receipt, for the participant, their
// verified guardian, or the payer. Handles both paid registrations (with
// amount, currency, receipt/batch reference, payment service and payment
// ID or offline reference) and free registrations (explicitly showing
// there was no fee). Reuses the school batch receipt's visual layout and
// the shared PrintButton for browser Save-as-PDF.

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("participant.receipt.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

const HUE = "green";

const CARD =
  "min-w-0 rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

const STATUS_TONE = {
  enrolled: "green",
  confirmed: "blue",
  withdrawn: "neutral",
  pending_payment: "marigold",
  refunded: "neutral",
  pending_guardian: "marigold",
  cancelled: "neutral",
} as const satisfies Record<RegistrationStatus, string>;

type Props = { params: Promise<{ id: string }> };

export default async function Page({ params }: Props) {
  return (
    <Section
      hue={HUE}
      tone="tint"
      width="prose"
      className="pt-10 sm:pt-14 print:pt-0"
    >
      <Receipt params={params} />
    </Section>
  );
}

async function Receipt({ params }: Props) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const [{ id }, t, batchT, statuses, format] = await Promise.all([
    params,
    getTranslations("participant.receipt"),
    getTranslations("payments.batch"),
    getTranslations("registration.status"),
    getFormatter(),
  ]);

  const result = await as(actor).getMyPaymentReceipt({ registrationId: id });
  if (!result.ok) notFound();

  const { receipt } = result;
  const formatDate = (date: Date) =>
    format.dateTime(date, {
      dateStyle: "long",
      timeZone: "Asia/Kolkata",
    });

  return (
    <>
      <PageHeader eyebrow={t("eyebrow")} tile={HUE} title={t("title")} />
      <div className="mt-8 flex flex-col gap-8">
        <div>
          <p className="text-lead font-semibold text-ink wrap-anywhere">
            {t("for", { competition: receipt.competition.name })}
          </p>
          {receipt.registrationNumber ? (
            <p className="mt-1 font-mono text-sm text-ink-muted wrap-anywhere">
              {receipt.registrationNumber}
            </p>
          ) : null}
        </div>

        <section aria-labelledby="receipt-payment-summary" className={CARD}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHeading
              id="receipt-payment-summary"
              title={t("summaryTitle")}
            />
            <Chip tone="green">
              {receipt.kind === "paid" ? t("statusPaid") : t("statusFree")}
            </Chip>
          </div>
          <p className="mt-3 text-ink">
            {receipt.kind === "paid"
              ? receipt.capturedAt
                ? t("paidOn", { date: formatDate(receipt.capturedAt) })
                : t("paidNoDate")
              : t("freeBody")}
          </p>
          <dl className="mt-4 grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 text-ink wrap-anywhere sm:grid-cols-[minmax(0,1fr)_auto]">
            <dt className="min-w-0">{t("amount")}</dt>
            <dd className="min-w-0 font-display font-semibold sm:text-end">
              {receipt.kind === "paid"
                ? formatPaise(receipt.amount.amountMinor)
                : t("freeAmount")}
            </dd>
            {receipt.kind === "paid" ? (
              <>
                <dt className="min-w-0">{t("receiptReference")}</dt>
                <dd className="min-w-0 font-mono text-sm wrap-anywhere sm:text-end">
                  {receipt.batchId}
                </dd>
                {receipt.captureMethod === "offline" &&
                receipt.offlineMethod ? (
                  <>
                    <dt className="min-w-0">{t("paymentMethod")}</dt>
                    <dd className="min-w-0 sm:text-end">
                      {t(`offlineMethod.${receipt.offlineMethod}`)}
                    </dd>
                    {receipt.offlineReference ? (
                      <>
                        <dt className="min-w-0">{t("offlineReference")}</dt>
                        <dd className="min-w-0 font-mono text-sm wrap-anywhere sm:text-end">
                          {receipt.offlineReference}
                        </dd>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <dt className="min-w-0">{t("gateway")}</dt>
                    <dd
                      className="min-w-0 sm:text-end"
                      data-gateway={receipt.gateway}
                    >
                      {batchT(`gatewayName.${receipt.gateway}`)}
                    </dd>
                    {receipt.gatewayPaymentId ? (
                      <>
                        <dt className="min-w-0">{t("paymentId")}</dt>
                        <dd className="min-w-0 font-mono text-sm wrap-anywhere sm:text-end">
                          {receipt.gatewayPaymentId}
                        </dd>
                      </>
                    ) : null}
                  </>
                )}
                {receipt.capturedAt ? (
                  <>
                    <dt className="min-w-0">{t("paidDate")}</dt>
                    <dd className="min-w-0 sm:text-end">
                      {formatDate(receipt.capturedAt)}
                    </dd>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <dt className="min-w-0">{t("feeStatus")}</dt>
                <dd className="min-w-0 sm:text-end">{t("noFeeValue")}</dd>
                <dt className="min-w-0">{t("confirmedDate")}</dt>
                <dd className="min-w-0 sm:text-end">
                  {formatDate(receipt.confirmedAt)}
                </dd>
              </>
            )}
          </dl>
        </section>

        <section aria-labelledby="receipt-registration" className={CARD}>
          <SectionHeading
            id="receipt-registration"
            title={t("registrationTitle")}
          />
          <dl className="mt-4 grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 text-ink wrap-anywhere sm:grid-cols-[minmax(0,1fr)_auto]">
            <dt className="min-w-0">{t("competition")}</dt>
            <dd className="min-w-0 font-semibold wrap-anywhere sm:text-end">
              {receipt.competition.name}
            </dd>
            <dt className="min-w-0">{t("participant")}</dt>
            <dd className="min-w-0 font-semibold wrap-anywhere sm:text-end">
              {receipt.participantName}
            </dd>
            {receipt.participantCode ? (
              <>
                <dt className="min-w-0">{t("participantCode")}</dt>
                <dd className="min-w-0 font-mono text-sm wrap-anywhere sm:text-end">
                  {receipt.participantCode}
                </dd>
              </>
            ) : null}
            <dt className="min-w-0">{t("registrationNumber")}</dt>
            <dd className="min-w-0 font-mono text-sm wrap-anywhere sm:text-end">
              {receipt.registrationNumber ?? t("noNumber")}
            </dd>
            <dt className="min-w-0">{t("registrationStatus")}</dt>
            <dd className="min-w-0 sm:text-end">
              <Chip tone={STATUS_TONE[receipt.status]}>
                {statuses(receipt.status)}
              </Chip>
            </dd>
          </dl>
        </section>

        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <PrintButton label={t("print")} />
          <ButtonLink href={APP_ROUTES.participant} variant="secondary">
            {t("back")}
          </ButtonLink>
        </div>
      </div>
    </>
  );
}
