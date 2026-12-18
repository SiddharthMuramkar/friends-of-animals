import { describe, expect, it, vi } from "vitest";

import { renderHtml, visibleText } from "@/test/render";

import { EventInfo, isEventFull, type PublicEvent } from "./event-info";
import { ChildBrowse } from "./my-registrations";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const OPENS_AT = new Date("2026-06-01T04:30:00Z");
const CLOSES_AT = new Date("2026-06-15T04:30:00Z");

function makeEvent(overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    id: "01938a00-0000-7000-8000-000000125001",
    slug: "compassion-workshop",
    kind: "event",
    status: "published",
    title: "Compassion workshop",
    summary: "Learn to help animals in your neighbourhood.",
    description: "Bring a notebook and water.",
    startsAt: new Date("2026-06-15T04:30:00Z"),
    endsAt: new Date("2026-06-15T06:30:00Z"),
    venueName: "Community Hall",
    address: "Public Park Road",
    city: "Pune",
    pinCode: "411001",
    onlineUrl: null,
    capacity: 10,
    placesLeft: 5,
    audience: "signed_in",
    waitlistEnabled: true,
    registrationWindow: {
      state: "open",
      opensAt: OPENS_AT,
      closesAt: CLOSES_AT,
    },
    ...overrides,
  };
}

describe("<EventInfo>", () => {
  it("shows open registration and places left when places are available", async () => {
    const html = await renderHtml(
      <EventInfo event={makeEvent({ placesLeft: 5, waitlistEnabled: true })} />
    );
    const text = visibleText(html);

    expect(text).toContain("Registration is open");
    expect(text).toContain("5 places left");
    expect(text).toContain(
      "If places fill, new registrations join the waitlist."
    );
    expect(text).not.toContain("Waitlist open");
    expect(text).not.toContain("All places are taken.");
  });

  it("shows unlimited capacity when capacity is not capped", async () => {
    const html = await renderHtml(
      <EventInfo
        event={makeEvent({
          capacity: null,
          placesLeft: null,
          waitlistEnabled: false,
        })}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Registration is open");
    expect(text).toContain("No capacity limit");
    expect(text).not.toContain("Waitlist open");
    expect(text).not.toContain("All places are taken.");
  });

  it("shows Waitlist open chip and clear waitlist copy when full with waitlist enabled", async () => {
    const html = await renderHtml(
      <EventInfo event={makeEvent({ placesLeft: 0, waitlistEnabled: true })} />
    );
    const text = visibleText(html);

    expect(text).toContain("Waitlist open");
    expect(text).toContain(
      "All places are taken. New registrations join the waitlist."
    );
    expect(text).not.toContain("Registration is open");
    expect(text).not.toContain("0 places left");
    expect(text).not.toContain(
      "If places fill, new registrations join the waitlist."
    );
  });

  it("shows Full chip and full copy when full without a waitlist", async () => {
    const html = await renderHtml(
      <EventInfo event={makeEvent({ placesLeft: 0, waitlistEnabled: false })} />
    );
    const text = visibleText(html);

    expect(html).toMatch(/>Full<\/span>/);
    expect(text).toContain("All places are taken.");
    expect(text).not.toContain("Registration is open");
    expect(text).not.toContain("Waitlist open");
    expect(text).not.toContain("0 places left");
    expect(text).not.toContain("New registrations join the waitlist.");
  });

  it("keeps closed registration accurate even when placesLeft is 0", async () => {
    const html = await renderHtml(
      <EventInfo
        event={makeEvent({
          placesLeft: 0,
          waitlistEnabled: true,
          registrationWindow: {
            state: "closed",
            opensAt: OPENS_AT,
            closesAt: CLOSES_AT,
          },
        })}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Registration has closed");
    expect(text).not.toContain("Waitlist open");
    expect(text).not.toContain("Registration is open");
    expect(text).not.toContain("All places are taken.");
    expect(text).not.toContain(
      "If places fill, new registrations join the waitlist."
    );
  });

  it("keeps not-open-yet state accurate", async () => {
    const html = await renderHtml(
      <EventInfo
        event={makeEvent({
          placesLeft: 10,
          waitlistEnabled: true,
          registrationWindow: {
            state: "not_open_yet",
            opensAt: OPENS_AT,
            closesAt: CLOSES_AT,
          },
        })}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Registration has not opened yet");
    expect(text).toContain("10 places left");
    expect(text).toContain(
      "If places fill, new registrations join the waitlist."
    );
  });

  it("keeps cancelled events accurate without capacity or waitlist claims", async () => {
    const html = await renderHtml(
      <EventInfo
        event={makeEvent({
          status: "cancelled",
          placesLeft: 0,
          waitlistEnabled: true,
          registrationWindow: { state: "unavailable" },
        })}
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Cancelled");
    expect(text).not.toContain("Registration is open");
    expect(text).not.toContain("Waitlist open");
    expect(text).not.toContain("All places are taken.");
    expect(text).not.toContain("places left");
  });
});

describe("<ChildBrowse>", () => {
  const childId = "01938a00-0000-7000-8000-000000999001";

  it("hides Register and shows a full message when full without a waitlist", async () => {
    const html = await renderHtml(
      <ChildBrowse
        rows={[]}
        events={[makeEvent({ placesLeft: 0, waitlistEnabled: false })]}
        childId={childId}
      />
    );
    const text = visibleText(html);

    expect(html).not.toContain("<button");
    expect(text).toContain("This event is full and has no waitlist.");
  });

  it("keeps the exact Register button when full with waitlist enabled", async () => {
    const html = await renderHtml(
      <ChildBrowse
        rows={[]}
        events={[makeEvent({ placesLeft: 0, waitlistEnabled: true })]}
        childId={childId}
      />
    );
    const text = visibleText(html);

    expect(html).toMatch(/<button[^>]*>Register<\/button>/);
    expect(text).toContain("Waitlist open");
    expect(text).not.toContain("This event is full and has no waitlist.");
  });

  it("keeps the Register button when places are available", async () => {
    const html = await renderHtml(
      <ChildBrowse
        rows={[]}
        events={[makeEvent({ placesLeft: 3, waitlistEnabled: false })]}
        childId={childId}
      />
    );

    expect(html).toMatch(/<button[^>]*>Register<\/button>/);
  });

  it("hides both Register and the full message when the child is already booked", async () => {
    const fullEvent = makeEvent({ placesLeft: 0, waitlistEnabled: false });
    const html = await renderHtml(
      <ChildBrowse
        rows={[
          {
            id: "01938a00-0000-7000-8000-000000888001",
            status: "registered",
            registeredAt: OPENS_AT,
            promotedAt: null,
            checkedInAt: null,
            position: null,
            event: fullEvent,
          },
        ]}
        events={[fullEvent]}
        childId={childId}
      />
    );
    const text = visibleText(html);

    expect(html).not.toContain("<button");
    expect(text).not.toContain("This event is full and has no waitlist.");
  });

  it("hides both Register and the full message when registration is closed", async () => {
    const html = await renderHtml(
      <ChildBrowse
        rows={[]}
        events={[
          makeEvent({
            placesLeft: 0,
            waitlistEnabled: false,
            registrationWindow: {
              state: "closed",
              opensAt: OPENS_AT,
              closesAt: CLOSES_AT,
            },
          }),
        ]}
        childId={childId}
      />
    );
    const text = visibleText(html);

    expect(html).not.toContain("<button");
    expect(text).not.toContain("This event is full and has no waitlist.");
  });
});

describe("isEventFull", () => {
  it("is true only for published, open events with zero places left", () => {
    expect(isEventFull(makeEvent({ placesLeft: 0 }))).toBe(true);
    expect(isEventFull(makeEvent({ placesLeft: 1 }))).toBe(false);
    expect(isEventFull(makeEvent({ capacity: null, placesLeft: null }))).toBe(
      false
    );
    expect(
      isEventFull(
        makeEvent({
          placesLeft: 0,
          registrationWindow: {
            state: "closed",
            opensAt: OPENS_AT,
            closesAt: CLOSES_AT,
          },
        })
      )
    ).toBe(false);
    expect(
      isEventFull(
        makeEvent({
          status: "cancelled",
          placesLeft: 0,
          registrationWindow: { state: "unavailable" },
        })
      )
    ).toBe(false);
  });
});
