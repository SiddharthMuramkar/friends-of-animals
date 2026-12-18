import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import {
  groupLabel,
  groupTemplates,
  readTemplateQuery,
  templateGroupId,
} from "./groups";

const KEY_NAMES = {
  identity: { welcome: "Welcome" },
  consent: { withdrawal_receipt: "Receipt for withdrawn consent" },
  contact: {
    acknowledgement: "Contact form acknowledgement",
    new_message: "New contact message",
  },
};

const EVENT_NAMES = {
  identity: { user_signed_up: "someone creates an account" },
  consent: { withdrawn: "someone withdraws their consent to messages" },
};

const GROUP_NAMES = {
  adoption: "Adoptions",
  certificates: "Certificates",
  consent: "Consent",
  contact: "Contact form",
  identity: "Accounts",
  refund: "Refunds",
};

const SAMPLE = [
  {
    key: "adoption.application_received",
    events: ["adoption.application_received"],
  },
  {
    key: "adoption.application_withdrawn",
    events: ["adoption.application_withdrawn"],
  },
  { key: "certificate.reissued", events: ["certificate.reissued"] },
  { key: "certificates.ready", events: ["certificates.ready"] },
  { key: "consent.withdrawal_receipt", events: ["consent.withdrawn"] },
  { key: "consent_form_reviewed", events: ["consent.form_reviewed"] },
  { key: "guardian_consent_link", events: [] },
  { key: "contact.acknowledgement", events: ["contact_message.received"] },
  { key: "identity.welcome", events: ["identity.user_signed_up"] },
  { key: "refund.processed", events: ["refund.processed"] },
];

describe("readTemplateQuery", () => {
  it("trims whitespace and caps length at 100 characters", () => {
    expect(readTemplateQuery({})).toBe("");
    expect(readTemplateQuery({ q: "  welcome  " })).toBe("welcome");
    expect(readTemplateQuery({ q: ["  first ", "second"] })).toBe("first");
    expect(readTemplateQuery({ q: "a".repeat(150) })).toHaveLength(100);
  });
});

describe("templateGroupId", () => {
  it("uses the segment before the first dot and normalizes known aliases", () => {
    expect(templateGroupId("adoption.application_withdrawn.organisation")).toBe(
      "adoption"
    );
    expect(templateGroupId("certificate.reissued")).toBe("certificates");
    expect(templateGroupId("certificates.ready")).toBe("certificates");
    expect(templateGroupId("consent_form_reviewed")).toBe("consent");
    expect(templateGroupId("guardian_consent_link")).toBe("consent");
    expect(templateGroupId("future_domain.notice")).toBe("future_domain");
  });
});

describe("groupLabel", () => {
  it("returns configured labels and formats unknown prefixes cleanly", () => {
    expect(groupLabel(GROUP_NAMES, "identity")).toBe("Accounts");
    expect(groupLabel(GROUP_NAMES, "auth")).toBe("Auth");
    expect(groupLabel(GROUP_NAMES, "foster_care")).toBe("Foster care");
  });
});

describe("groupTemplates", () => {
  it("groups every template by domain prefix sorted alphabetically by label", () => {
    const result = groupTemplates(SAMPLE, {
      query: "",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });

    expect(result.matchedCount).toBe(SAMPLE.length);
    expect(
      result.groups.map((g) => [g.id, g.label, g.templates.length])
    ).toEqual([
      ["identity", "Accounts", 1],
      ["adoption", "Adoptions", 2],
      ["certificates", "Certificates", 2],
      ["consent", "Consent", 3],
      ["contact", "Contact form", 1],
      ["refund", "Refunds", 1],
    ]);
  });

  it("filters by readable name, raw key, raw event type, and readable event name", () => {
    const byName = groupTemplates(SAMPLE, {
      query: "Welcome",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(byName.matchedCount).toBe(1);
    expect(byName.groups[0]?.templates.map((t) => t.key)).toEqual([
      "identity.welcome",
    ]);

    const byKey = groupTemplates(SAMPLE, {
      query: "refund.processed",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(byKey.matchedCount).toBe(1);
    expect(byKey.groups[0]?.id).toBe("refund");

    const byEventType = groupTemplates(SAMPLE, {
      query: "contact_message.received",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(byEventType.matchedCount).toBe(1);
    expect(byEventType.groups[0]?.templates.map((t) => t.key)).toEqual([
      "contact.acknowledgement",
    ]);

    const byReadableEvent = groupTemplates(SAMPLE, {
      query: "creates an account",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(byReadableEvent.matchedCount).toBe(1);
    expect(byReadableEvent.groups[0]?.templates.map((t) => t.key)).toEqual([
      "identity.welcome",
    ]);
  });

  it("supports multi-word queries and returns empty when nothing matches", () => {
    const multi = groupTemplates(SAMPLE, {
      query: "adoption withdrawn",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(multi.matchedCount).toBe(1);
    expect(multi.groups[0]?.templates.map((t) => t.key)).toEqual([
      "adoption.application_withdrawn",
    ]);

    const none = groupTemplates(SAMPLE, {
      query: "no-such-template",
      keyNames: KEY_NAMES,
      eventNames: EVENT_NAMES,
      groupNames: GROUP_NAMES,
    });
    expect(none.matchedCount).toBe(0);
    expect(none.groups).toEqual([]);
  });

  it("places Accounts (identity) first across all configured message groups", () => {
    const groupNames: Record<string, string> =
      messages.adminTemplates.list.groups;
    const allConfigured = Object.keys(groupNames).map((prefix) => ({
      key: `${prefix}.sample`,
      events: [],
    }));
    const { groups } = groupTemplates(allConfigured, {
      query: "",
      keyNames: {},
      eventNames: {},
      groupNames,
    });
    expect(groups[0]?.id).toBe("identity");
    expect(groups[0]?.label).toBe("Accounts");
  });
});
