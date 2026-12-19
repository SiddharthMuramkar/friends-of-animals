import {
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form";
import { ButtonLink } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { Disclosure } from "@/components/site/disclosure";
import { SectionHeading } from "@/components/site/heading";
import {
  PRIZE_FULFILLMENT_NOTE_MAX,
  PRIZE_FULFILLMENT_STATUSES,
  PRIZE_TRACKING_REFERENCE_MAX,
  type PrizeFulfillmentStatus,
  type PrizeFulfillmentSummary,
} from "@/server/modules/results/domain/prize-fulfillment";
import { resultsFilterHref } from "../_lib/filter";

export const PRIZE_STATUS_TONE: Record<
  PrizeFulfillmentStatus,
  "marigold" | "blue" | "green" | "neutral"
> = {
  pending: "marigold",
  dispatched: "blue",
  delivered: "green",
  not_applicable: "neutral",
};

export type PrizeFulfillmentLabels = {
  heading: string;
  help: string;
  summaryLabel: string;
  filterLabel: string;
  filterAll: (count: number) => string;
  filterStatus: (statusLabel: string, count: number) => string;
  statuses: Record<PrizeFulfillmentStatus, string>;
  dispatchedAt: (at: string) => string;
  deliveredAt: (at: string) => string;
  trackingReference: (reference: string) => string;
  note: (text: string) => string;
  manage: string;
  formLabel: (entryCode: string) => string;
  statusLabel: string;
  selectStatus: string;
  trackingLabel: string;
  trackingHint: string;
  noteLabel: string;
  noteHint: string;
  save: string;
  working: string;
};

export type PrizeFulfillmentAward = {
  entryId: string;
  entryCode: string;
  prizeStatus: PrizeFulfillmentStatus;
  prizeTrackingReference: string | null;
  prizeFulfillmentNote: string | null;
  prizeDispatchedAt: Date | null;
  prizeDeliveredAt: Date | null;
};

export function PrizeFulfillmentSummaryBar({
  competitionId,
  activeStatus,
  summary,
  labels,
}: {
  competitionId: string;
  activeStatus?: PrizeFulfillmentStatus;
  summary: PrizeFulfillmentSummary;
  labels: PrizeFulfillmentLabels;
}) {
  return (
    <section className="grid gap-4 rounded-3xl border-2 border-border bg-surface p-5 sm:p-6">
      <SectionHeading title={labels.heading} />
      <p className="text-ink-muted">{labels.help}</p>
      <dl
        aria-label={labels.summaryLabel}
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        {PRIZE_FULFILLMENT_STATUSES.map((status) => (
          <div
            key={status}
            className="grid min-w-0 gap-1 rounded-2xl border border-border bg-surface-muted p-3"
          >
            <dt className="text-sm font-semibold text-ink-muted wrap-anywhere">
              {labels.statuses[status]}
            </dt>
            <dd className="text-h3 font-bold text-ink">{summary[status]}</dd>
          </div>
        ))}
      </dl>
      <nav
        aria-label={labels.filterLabel}
        className="flex flex-wrap gap-2 pt-1"
      >
        <ButtonLink
          href={resultsFilterHref(competitionId)}
          variant={activeStatus === undefined ? "primary" : "secondary"}
          aria-current={activeStatus === undefined ? "true" : undefined}
        >
          {labels.filterAll(summary.total)}
        </ButtonLink>
        {PRIZE_FULFILLMENT_STATUSES.map((status) => {
          const active = activeStatus === status;
          return (
            <ButtonLink
              key={status}
              href={resultsFilterHref(competitionId, status)}
              variant={active ? "primary" : "secondary"}
              aria-current={active ? "true" : undefined}
            >
              {labels.filterStatus(labels.statuses[status], summary[status])}
            </ButtonLink>
          );
        })}
      </nav>
    </section>
  );
}

export function PrizeFulfillmentAwardDetails({
  competitionId,
  releaseId,
  award,
  activeStatus,
  canUpdate,
  action,
  formatDate,
  labels,
}: {
  competitionId: string;
  releaseId: string;
  award: PrizeFulfillmentAward;
  activeStatus?: PrizeFulfillmentStatus;
  canUpdate: boolean;
  action: (formData: FormData) => void | Promise<void>;
  formatDate: (date: Date) => string;
  labels: PrizeFulfillmentLabels;
}) {
  const statusOptions = PRIZE_FULFILLMENT_STATUSES.map((status) => ({
    value: status,
    label: labels.statuses[status],
  }));

  return (
    <div className="mt-2 grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={PRIZE_STATUS_TONE[award.prizeStatus]}>
          {labels.statuses[award.prizeStatus]}
        </Chip>
      </div>
      {award.prizeDispatchedAt && (
        <p className="text-sm text-ink-muted wrap-anywhere">
          {labels.dispatchedAt(formatDate(award.prizeDispatchedAt))}
        </p>
      )}
      {award.prizeDeliveredAt && (
        <p className="text-sm text-ink-muted wrap-anywhere">
          {labels.deliveredAt(formatDate(award.prizeDeliveredAt))}
        </p>
      )}
      {award.prizeTrackingReference && (
        <p className="text-sm text-ink wrap-anywhere">
          {labels.trackingReference(award.prizeTrackingReference)}
        </p>
      )}
      {award.prizeFulfillmentNote && (
        <p className="text-sm whitespace-pre-wrap text-ink wrap-anywhere">
          {labels.note(award.prizeFulfillmentNote)}
        </p>
      )}
      {canUpdate && (
        <Disclosure
          className="mt-1"
          summary={
            <>
              {labels.manage}
              <span className="sr-only"> {award.entryCode}</span>
            </>
          }
        >
          <form
            action={action}
            className="grid min-w-0 gap-4"
            aria-label={labels.formLabel(award.entryCode)}
          >
            <input type="hidden" name="competitionId" value={competitionId} />
            <input type="hidden" name="operation" value="update_prize" />
            <input type="hidden" name="releaseId" value={releaseId} />
            <input type="hidden" name="entryId" value={award.entryId} />
            {activeStatus && (
              <input
                type="hidden"
                name="prizeStatusFilter"
                value={activeStatus}
              />
            )}
            <SelectField
              id={`prize-status-${award.entryId}`}
              name="prizeStatus"
              label={labels.statusLabel}
              placeholder={labels.selectStatus}
              defaultValue={award.prizeStatus}
              options={statusOptions}
              required
            />
            <TextField
              id={`prize-tracking-${award.entryId}`}
              name="trackingReference"
              label={labels.trackingLabel}
              hint={labels.trackingHint}
              defaultValue={award.prizeTrackingReference ?? ""}
              maxLength={PRIZE_TRACKING_REFERENCE_MAX}
              autoComplete="off"
            />
            <TextAreaField
              id={`prize-note-${award.entryId}`}
              name="fulfillmentNote"
              label={labels.noteLabel}
              hint={labels.noteHint}
              defaultValue={award.prizeFulfillmentNote ?? ""}
              maxLength={PRIZE_FULFILLMENT_NOTE_MAX}
              rows={3}
            />
            <SubmitButton pendingLabel={labels.working}>
              {labels.save}
            </SubmitButton>
          </form>
        </Disclosure>
      )}
    </div>
  );
}
