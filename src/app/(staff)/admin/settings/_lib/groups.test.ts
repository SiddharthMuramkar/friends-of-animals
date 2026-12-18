import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import {
  SETTING_KEYS,
  SETTINGS,
  type SettingKey,
} from "@/server/modules/settings";

import { groupSettings, settingDomain } from "./groups";

const LABELS: Record<string, string> = {
  "auth.staffSessionHours": "Staff session length",
  "auth.googleSignIn": "Sign-in with Google",
  "org.has80G": "80G registration held",
  "org.foaFacilityAddress": "Artwork receiving address",
  "retention.capturedMessagesDays": "Keep captured test messages",
};

const DESCRIPTIONS: Record<string, string> = {
  "auth.staffSessionHours": "How long staff stay signed in.",
  "auth.googleSignIn": "Lets people sign in with Google.",
  "org.has80G": "Turn on once FOA holds 80G registration for tax receipts.",
  "org.foaFacilityAddress": "Confirmed FOA facility address for originals.",
  "retention.capturedMessagesDays": "Days a captured test message is kept.",
};

const DOMAINS: Record<string, string> = {
  auth: "Sign-in and access",
  org: "Organisation and tax",
  retention: "Data retention",
};

const SAMPLE = [
  { key: "auth.staffSessionHours", value: 12, defaultValue: 12 },
  { key: "org.has80G", value: true, defaultValue: false },
  { key: "auth.googleSignIn", value: true, defaultValue: true },
  {
    key: "retention.capturedMessagesDays",
    value: 45,
    defaultValue: 30,
  },
  { key: "org.foaFacilityAddress", value: "", defaultValue: "" },
] as const;

const lookup = {
  labelOf: (key: string) => LABELS[key] ?? key,
  descriptionOf: (key: string) => DESCRIPTIONS[key] ?? "",
  domainLabelOf: (domain: string) => DOMAINS[domain] ?? domain,
};

describe("settingDomain", () => {
  it("extracts the segment before the first dot", () => {
    expect(settingDomain("auth.staffSessionHours")).toBe("auth");
    expect(settingDomain("retention.capturedMessagesDays")).toBe("retention");
    expect(settingDomain("plain")).toBe("plain");
  });
});

describe("groupSettings", () => {
  it("groups by dot-prefix in first-seen order and counts changed values", () => {
    const groups = groupSettings(SAMPLE, { query: "", ...lookup });
    expect(groups.map((g) => g.domain)).toEqual(["auth", "org", "retention"]);
    expect(groups[0]).toEqual({
      domain: "auth",
      label: "Sign-in and access",
      items: [SAMPLE[0], SAMPLE[2]],
      changedCount: 0,
    });
    expect(groups[1]).toEqual({
      domain: "org",
      label: "Organisation and tax",
      items: [SAMPLE[1], SAMPLE[4]],
      changedCount: 1,
    });
    expect(groups[2]?.changedCount).toBe(1);
  });

  it("matches by setting key, label, description, or domain label", () => {
    expect(
      groupSettings(SAMPLE, { query: "foaFacilityAddress", ...lookup }).flatMap(
        (g) => g.items.map((i) => i.key)
      )
    ).toEqual(["org.foaFacilityAddress"]);

    expect(
      groupSettings(SAMPLE, { query: "google sign", ...lookup }).flatMap((g) =>
        g.items.map((i) => i.key)
      )
    ).toEqual(["auth.googleSignIn"]);

    expect(
      groupSettings(SAMPLE, { query: "tax receipts", ...lookup }).flatMap((g) =>
        g.items.map((i) => i.key)
      )
    ).toEqual(["org.has80G"]);

    expect(
      groupSettings(SAMPLE, { query: "Data retention", ...lookup }).flatMap(
        (g) => g.items.map((i) => i.key)
      )
    ).toEqual(["retention.capturedMessagesDays"]);
  });

  it("treats whitespace-only queries as unfiltered and returns empty on no match", () => {
    expect(groupSettings(SAMPLE, { query: "   ", ...lookup })).toHaveLength(3);
    expect(
      groupSettings(SAMPLE, { query: "no-such-setting", ...lookup })
    ).toEqual([]);
  });

  it("groups every catalogue setting without dropping any", () => {
    const all = SETTING_KEYS.map((key) => ({
      key,
      value: SETTINGS[key].default,
      defaultValue: SETTINGS[key].default,
    }));
    const groups = groupSettings(all, {
      query: "",
      labelOf: (key: SettingKey) => key,
      descriptionOf: () => "",
      domainLabelOf: (domain) =>
        (messages.adminSettings.groups as Record<string, string>)[domain] ??
        domain,
    });
    const total = groups.reduce((sum, g) => sum + g.items.length, 0);
    expect(total).toBe(SETTING_KEYS.length);
    expect(groups.length).toBe(21);
  });
});
