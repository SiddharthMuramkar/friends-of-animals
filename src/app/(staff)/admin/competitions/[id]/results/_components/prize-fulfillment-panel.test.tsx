import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PrizeFulfillmentSummaryBar,
  PrizeFulfillmentAwardDetails,
  type PrizeFulfillmentLabels,
} from "./prize-fulfillment-panel";

const COMP_ID = "01938a00-0000-7000-8000-000000002101";
const RELEASE_ID = "01938a00-0000-7000-8000-000000002202";
const ENTRY_ID = "01938a00-0000-7000-8000-000000002303";

const LABELS: PrizeFulfillmentLabels = {
  heading: "Prize dispatch and delivery",
  help: "Track each winner's prize from preparation through dispatch and delivery.",
  summaryLabel: "Prize fulfillment summary",
  filterLabel: "Filter by prize status",
  filterAll: (count) => `All (${count})`,
  filterStatus: (status, count) => `${status} (${count})`,
  statuses: {
    pending: "Pending",
    dispatched: "Dispatched",
    delivered: "Delivered",
    not_applicable: "Not applicable",
  },
  dispatchedAt: (at) => `Dispatched: ${at}`,
  deliveredAt: (at) => `Delivered: ${at}`,
  trackingReference: (ref) => `Tracking reference: ${ref}`,
  note: (text) => `Fulfillment note: ${text}`,
  manage: "Update prize status",
  formLabel: (entryCode) => `Update prize fulfillment for ${entryCode}`,
  statusLabel: "Prize status (Required)",
  selectStatus: "Choose a status",
  trackingLabel: "Courier or tracking reference",
  trackingHint: "Optional. Up to 200 characters.",
  noteLabel: "Dispatch or delivery note",
  noteHint: "Optional. Up to 500 characters.",
  save: "Save prize status",
  working: "Working…",
};

describe("PrizeFulfillmentSummaryBar", () => {
  it("renders summary counts and status filter links with active aria-current", () => {
    const html = renderToStaticMarkup(
      <PrizeFulfillmentSummaryBar
        competitionId={COMP_ID}
        activeStatus="pending"
        summary={{
          total: 5,
          pending: 2,
          dispatched: 1,
          delivered: 1,
          not_applicable: 1,
        }}
        labels={LABELS}
      />
    );
    expect(html).toContain("Prize dispatch and delivery");
    expect(html).toContain("All (5)");
    expect(html).toContain("Pending (2)");
    expect(html).toContain("Dispatched (1)");
    expect(html).toContain("Delivered (1)");
    expect(html).toContain("Not applicable (1)");
    expect(html).toContain(
      `href="/admin/competitions/${COMP_ID}/results?prizeStatus=pending"`
    );
    expect(html).toContain('aria-current="true"');
  });
});

describe("PrizeFulfillmentAwardDetails", () => {
  it("renders timestamps, tracking note and inline disclosure update form when published", () => {
    const noopAction = async () => {};
    const html = renderToStaticMarkup(
      <PrizeFulfillmentAwardDetails
        competitionId={COMP_ID}
        releaseId={RELEASE_ID}
        activeStatus="dispatched"
        canUpdate={true}
        action={noopAction}
        formatDate={(d) => d.toISOString()}
        labels={LABELS}
        award={{
          entryId: ENTRY_ID,
          entryCode: "PAWS27-E-7K3QZ9",
          prizeStatus: "dispatched",
          prizeTrackingReference: "BLUEDART-1234",
          prizeFulfillmentNote: "Sent to school office",
          prizeDispatchedAt: new Date("2027-02-01T10:00:00.000Z"),
          prizeDeliveredAt: null,
        }}
      />
    );
    expect(html).toContain("Dispatched: 2027-02-01T10:00:00.000Z");
    expect(html).toContain("Tracking reference: BLUEDART-1234");
    expect(html).toContain("Fulfillment note: Sent to school office");
    expect(html).toContain('name="operation" value="update_prize"');
    expect(html).toContain(`name="entryId" value="${ENTRY_ID}"`);
    expect(html).toContain('name="prizeStatusFilter" value="dispatched"');
    expect(html).toContain('name="prizeStatus"');
    expect(html).toContain('name="trackingReference"');
    expect(html).toContain('name="fulfillmentNote"');
    expect(html).toContain("Save prize status");
  });

  it("omits the update disclosure form when release is not published", () => {
    const noopAction = async () => {};
    const html = renderToStaticMarkup(
      <PrizeFulfillmentAwardDetails
        competitionId={COMP_ID}
        releaseId={RELEASE_ID}
        activeStatus={undefined}
        canUpdate={false}
        action={noopAction}
        formatDate={(d) => d.toISOString()}
        labels={LABELS}
        award={{
          entryId: ENTRY_ID,
          entryCode: "PAWS27-E-7K3QZ9",
          prizeStatus: "pending",
          prizeTrackingReference: null,
          prizeFulfillmentNote: null,
          prizeDispatchedAt: null,
          prizeDeliveredAt: null,
        }}
      />
    );
    expect(html).toContain("Pending");
    expect(html).not.toContain('name="operation" value="update_prize"');
    expect(html).not.toContain("Save prize status");
  });
});
