import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import adminCompetitionsMessages from "../../../../../../messages/en-IN/adminCompetitions.json";
import { problemMessage, refusalOutcome } from "./form-view";

describe("refusalOutcome", () => {
  it("marks each field a save refused, under one alert", () => {
    expect(
      refusalOutcome({
        ok: false,
        error: "invalid_input",
        fields: ["name", "ageGroups", "shortlistPerCategory"],
      })
    ).toEqual({
      alert: "invalid_input",
      errors: {
        name: [{ key: "errors.name" }],
        ageGroups: [{ key: "errors.ageGroups" }],
        shortlistPerCategory: [{ key: "errors.number" }],
      },
    });
  });

  it("puts code refusals on the code field", () => {
    expect(refusalOutcome({ ok: false, error: "code_taken" })).toEqual({
      alert: "code_taken",
      errors: { code: [{ key: "errors.codeTaken" }] },
    });
    expect(refusalOutcome({ ok: false, error: "invalid_code" })).toEqual({
      alert: "invalid_code",
      errors: { code: [{ key: "errors.codeFormat" }] },
    });
    expect(refusalOutcome({ ok: false, error: "code_locked" })).toEqual({
      alert: "code_locked",
      errors: { code: [{ key: "errors.codeLocked" }] },
    });
  });

  it("puts a date that never existed on its own input", () => {
    expect(
      refusalOutcome({
        ok: false,
        error: "invalid_date",
        fields: ["ageCutoffDate", "keyDates.submissions_close"],
      })
    ).toEqual({
      alert: "invalid_date",
      errors: {
        ageCutoffDate: [{ key: "errors.date" }],
        "keyDates.submissions_close": [{ key: "errors.date" }],
      },
    });
  });

  it("lists a published competition's gaps against their fields", () => {
    expect(
      refusalOutcome({
        ok: false,
        error: "not_ready",
        problems: [
          { field: "rules", code: "required" },
          { field: "ageGroups", code: "overlaps", index: 1, other: 0 },
          { field: "ageGroups", code: "range_inverted", index: 0 },
        ],
      })
    ).toEqual({
      alert: "not_ready",
      errors: {
        rules: [{ key: "problems.required", labels: { field: "form.rules" } }],
        ageGroups: [
          { key: "problems.overlaps", values: { row: 2, other: 1 } },
          { key: "problems.range_inverted", values: { row: 1 } },
        ],
      },
    });
  });

  it("marks ageGroups when removing an age group that already has registrations", () => {
    expect(
      refusalOutcome({
        ok: false,
        error: "age_group_in_use",
        ageGroups: ["Group A"],
      })
    ).toEqual({
      alert: "age_group_in_use",
      errors: {
        ageGroups: [
          { key: "errors.ageGroupInUseNamed", values: { label: "Group A" } },
        ],
      },
    });
    expect(
      refusalOutcome({
        ok: false,
        error: "age_group_in_use",
        ageGroups: [],
      })
    ).toEqual({
      alert: "age_group_in_use",
      errors: {
        ageGroups: [{ key: "errors.ageGroupInUse" }],
      },
    });
  });

  it("marks categories when removing a category that is already in use", () => {
    expect(
      refusalOutcome({
        ok: false,
        error: "category_in_use",
        categories: [{ discipline: "essay", ageGroup: "Adults" }],
      })
    ).toEqual({
      alert: "category_in_use",
      errors: {
        categories: [
          {
            key: "errors.categoryInUseNamed",
            values: { ageGroup: "Adults" },
            labels: { discipline: "vocabulary.discipline.essay" },
          },
        ],
      },
    });
    expect(
      refusalOutcome({
        ok: false,
        error: "category_in_use",
        categories: [],
      })
    ).toEqual({
      alert: "category_in_use",
      errors: {
        categories: [{ key: "errors.categoryInUse" }],
      },
    });
  });

  it("translates age_group_in_use and category_in_use outcomes with real messages", () => {
    const t = createTranslator({
      locale: "en-IN",
      namespace: "adminCompetitions",
      messages: adminCompetitionsMessages,
    });
    const say = t as unknown as (
      key: string,
      values?: Record<string, string | number>
    ) => string;

    const ageOutcome = refusalOutcome({
      ok: false,
      error: "age_group_in_use",
      ageGroups: ["Group A"],
    });
    expect(say(`alerts.${ageOutcome.alert}`)).toBe(
      "An age group with registrations can't be removed."
    );
    const ageMessage = ageOutcome.errors.ageGroups?.[0];
    expect(ageMessage).toBeDefined();
    expect(say(ageMessage!.key, ageMessage!.values)).toBe(
      "Group A: already has registrations and can't be removed."
    );

    const catOutcome = refusalOutcome({
      ok: false,
      error: "category_in_use",
      categories: [{ discipline: "essay", ageGroup: "Adults" }],
    });
    expect(say(`alerts.${catOutcome.alert}`)).toBe(
      "A category that is already in use can't be removed."
    );
    const catMessage = catOutcome.errors.categories?.[0];
    expect(catMessage).toBeDefined();
    const labels = Object.fromEntries(
      Object.entries(catMessage!.labels ?? {}).map(([k, v]) => [k, say(v)])
    );
    expect(say(catMessage!.key, { ...catMessage!.values, ...labels })).toBe(
      "Essay (Adults): already in use and can't be removed."
    );
  });

  it("says not found with no field to mark", () => {
    expect(refusalOutcome({ ok: false, error: "not_found" })).toEqual({
      alert: "not_found",
      errors: {},
    });
  });
});

describe("problemMessage", () => {
  it.each([
    [
      { field: "theme", code: "required" },
      "theme",
      { key: "problems.required", labels: { field: "form.theme" } },
    ],
    [
      { field: "ageCutoffDate", code: "invalid" },
      "ageCutoffDate",
      { key: "problems.dateInvalid", labels: { field: "form.ageCutoffDate" } },
    ],
    [
      { field: "ageGroups", code: "none" },
      "ageGroups",
      { key: "problems.ageGroupsNone" },
    ],
    [
      { field: "categories", code: "unknown_age_group", index: 2 },
      "categories",
      { key: "problems.unknown_age_group", values: { row: 3 } },
    ],
    [
      { field: "physicalArtwork", code: "out_of_range" },
      "physicalArtwork",
      {
        key: "problems.out_of_range",
        labels: { field: "form.physicalArtworkTopN" },
      },
    ],
    [
      { field: "keyDates", code: "required", kind: "registration_opens" },
      "keyDates.registration_opens",
      {
        key: "problems.keyDateRequired",
        labels: { kind: "vocabulary.keyDate.registration_opens" },
      },
    ],
    [
      {
        field: "keyDates",
        code: "must_follow",
        kind: "registration_closes",
        other: "registration_opens",
      },
      "keyDates.registration_closes",
      {
        key: "problems.keyDateMustFollow",
        labels: {
          kind: "vocabulary.keyDate.registration_closes",
          other: "vocabulary.keyDate.registration_opens",
        },
      },
    ],
    [
      {
        field: "keyDates",
        code: "must_follow",
        kind: "submissions_open",
        other: "registration_opens",
      },
      "keyDates.submissions_open",
      {
        key: "problems.keyDateNotBefore",
        labels: {
          kind: "vocabulary.keyDate.submissions_open",
          other: "vocabulary.keyDate.registration_opens",
        },
      },
    ],
    [
      {
        field: "keyDates",
        code: "must_follow",
        kind: "submissions_close",
        other: "submissions_open",
      },
      "keyDates.submissions_close",
      {
        key: "problems.keyDateMustFollow",
        labels: {
          kind: "vocabulary.keyDate.submissions_close",
          other: "vocabulary.keyDate.submissions_open",
        },
      },
    ],
    [
      {
        field: "keyDates",
        code: "must_follow",
        kind: "submissions_close",
        other: "registration_closes",
      },
      "keyDates.submissions_close",
      {
        key: "problems.keyDateNotBefore",
        labels: {
          kind: "vocabulary.keyDate.submissions_close",
          other: "vocabulary.keyDate.registration_closes",
        },
      },
    ],
    [
      { field: "fees", code: "required", route: "individual" },
      "fees",
      {
        key: "problems.feeRequired",
        labels: { route: "vocabulary.feeRoute.individual" },
      },
    ],
    [
      { field: "fees", code: "required", route: "institution" },
      "fees",
      {
        key: "problems.feeRequired",
        labels: { route: "vocabulary.feeRoute.institution" },
      },
    ],
    [
      { field: "documents", code: "required", purpose: "competition_terms" },
      "documents",
      {
        key: "problems.documentRequired",
        labels: { document: "vocabulary.documentPurpose.competition_terms" },
      },
    ],
    [
      { field: "documents", code: "required", purpose: "privacy_notice" },
      "documents",
      {
        key: "problems.documentRequired",
        labels: { document: "vocabulary.documentPurpose.privacy_notice" },
      },
    ],
    [
      { field: "documents", code: "required", purpose: "participation" },
      "documents",
      {
        key: "problems.documentRequired",
        labels: { document: "vocabulary.documentPurpose.participation" },
      },
    ],
  ] as const)("words %j against its field", (problem, field, message) => {
    expect(problemMessage(problem)).toEqual({ field, message });
  });

  it("translates fee and required-document publish problems with real messages", () => {
    const t = createTranslator({
      locale: "en-IN",
      namespace: "adminCompetitions",
      messages: adminCompetitionsMessages,
    });
    const say = t as unknown as (
      key: string,
      values?: Record<string, string | number>
    ) => string;
    const render = (problem: Parameters<typeof problemMessage>[0]) => {
      const { message } = problemMessage(problem);
      const labels = Object.fromEntries(
        Object.entries(message.labels ?? {}).map(([k, v]) => [k, say(v)])
      );
      return say(message.key, { ...message.values, ...labels });
    };

    expect(
      render({ field: "fees", code: "required", route: "individual" })
    ).toBe(
      "Individual entry fee: set a fee (enter 0 for free) under Fees, prizes and terms."
    );
    expect(
      render({ field: "fees", code: "required", route: "institution" })
    ).toBe(
      "School and institution entry fee: set a fee (enter 0 for free) under Fees, prizes and terms."
    );
    expect(
      render({
        field: "documents",
        code: "required",
        purpose: "competition_terms",
      })
    ).toBe(
      "Competition terms: attach a published version under Fees, prizes and terms."
    );
    expect(
      render({
        field: "documents",
        code: "required",
        purpose: "privacy_notice",
      })
    ).toBe(
      "Privacy policy: attach a published version under Fees, prizes and terms."
    );
    expect(
      render({
        field: "documents",
        code: "required",
        purpose: "participation",
      })
    ).toBe(
      "Consent to take part (guardians): attach a published version under Fees, prizes and terms."
    );
    expect(
      render({
        field: "keyDates",
        code: "must_follow",
        kind: "submissions_open",
        other: "registration_opens",
      })
    ).toBe("Submissions open: can't come before Registration opens.");
    expect(
      render({
        field: "keyDates",
        code: "must_follow",
        kind: "submissions_close",
        other: "submissions_open",
      })
    ).toBe("Submissions close: must come after Submissions open.");
  });
});
