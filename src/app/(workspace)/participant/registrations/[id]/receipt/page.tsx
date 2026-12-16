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
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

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
            <p className="mt-1 font-mono text-sm text-ink-muted">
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
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-ink">
            <dt>{t("amount")}</dt>
            <dd className="text-end font-display font-semibold">
              {receipt.kind === "paid"
                ? formatPaise(receipt.amount.amountMinor)
                : t("freeAmount")}
            </dd>
            {receipt.kind === "paid" ? (
              <>
                <dt>{t("receiptReference")}</dt>
                <dd className="text-end font-mono text-sm wrap-anywhere">
                  {receipt.batchId}
                </dd>
                {receipt.captureMethod === "offline" &&
                receipt.offlineMethod ? (
                  <>
                    <dt>{t("paymentMethod")}</dt>
                    <dd className="text-end">
                      {t(`offlineMethod.${receipt.offlineMethod}`)}
                    </dd>
                    {receipt.offlineReference ? (
                      <>
                        <dt>{t("offlineReference")}</dt>
                        <dd className="text-end font-mono text-sm wrap-anywhere">
                          {receipt.offlineReference}
                        </dd>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <dt>{t("gateway")}</dt>
                    <dd className="text-end" data-gateway={receipt.gateway}>
                      {batchT(`gatewayName.${receipt.gateway}`)}
                    </dd>
                    {receipt.gatewayPaymentId ? (
                      <>
                        <dt>{t("paymentId")}</dt>
                        <dd className="text-end font-mono text-sm wrap-anywhere">
                          {receipt.gatewayPaymentId}
                        </dd>
                      </>
                    ) : null}
                  </>
                )}
                {receipt.capturedAt ? (
                  <>
                    <dt>{t("paidDate")}</dt>
                    <dd className="text-end">
                      {formatDate(receipt.capturedAt)}
                    </dd>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <dt>{t("feeStatus")}</dt>
                <dd className="text-end">{t("noFeeValue")}</dd>
                <dt>{t("confirmedDate")}</dt>
                <dd className="text-end">{formatDate(receipt.confirmedAt)}</dd>
              </>
            )}
          </dl>
        </section>

        <section aria-labelledby="receipt-registration" className={CARD}>
          <SectionHeading
            id="receipt-registration"
            title={t("registrationTitle")}
          />
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-ink">
            <dt>{t("competition")}</dt>
            <dd className="text-end font-semibold wrap-anywhere">
              {receipt.competition.name}
            </dd>
            <dt>{t("participant")}</dt>
            <dd className="text-end font-semibold wrap-anywhere">
              {receipt.participantName}
            </dd>
            {receipt.participantCode ? (
              <>
                <dt>{t("participantCode")}</dt>
                <dd className="text-end font-mono text-sm">
                  {receipt.participantCode}
                </dd>
              </>
            ) : null}
            <dt>{t("registrationNumber")}</dt>
            <dd className="text-end font-mono text-sm">
              {receipt.registrationNumber ?? t("noNumber")}
            </dd>
            <dt>{t("registrationStatus")}</dt>
            <dd className="text-end">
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
