import { describe, expect, it } from "vitest";

import adminCompetitionsMessages from "../../../../../../messages/en-IN/adminCompetitions.json";
import { DEFAULT_FIELDS } from "@/server/modules/competitions/fields";
import { renderHtml, visibleText } from "@/test/render";

import { CompetitionForm } from "../_components/competition-form";
import type { CompetitionFormView } from "./form-state";

const { form: labels, vocabulary } =
  adminCompetitionsMessages.adminCompetitions;

async function noopAction(
  state: CompetitionFormView
): Promise<CompetitionFormView> {
  return state;
}

describe("<CompetitionForm>", () => {
  it("renders hidden ageGroup.id inputs preserving existing UUIDs and blank values for new rows", async () => {
    const existingId = "01938a00-0000-7000-8000-0000000000aa";
    const html = await renderHtml(
      <CompetitionForm
        action={noopAction}
        initial={{
          attempt: 0,
          values: {
            ...DEFAULT_FIELDS,
            code: "PAWS27",
            name: "Paws",
            disciplines: ["drawing"],
            ageGroups: [
              { id: existingId, label: "Juniors", minAge: 5, maxAge: 8 },
              { label: "Seniors", minAge: 9, maxAge: 12 },
            ],
            categories: [
              { discipline: "drawing", ageGroup: "Juniors" },
              { discipline: "drawing", ageGroup: "Seniors" },
            ],
          },
          errors: {},
        }}
        labels={labels}
        vocabulary={vocabulary}
        problemLabel="Problem"
        submit={{ label: labels.save, pending: labels.saving }}
        videoEnabled={false}
      />
    );

    const hiddenIds = [
      ...html.matchAll(
        /<input[^>]*type="hidden"[^>]*name="ageGroup\.id"[^>]*value="([^"]*)"/g
      ),
    ].map((m) => m[1]);
    expect(hiddenIds).toEqual([existingId, ""]);
  });

  it("shows alert and field errors for age_group_in_use and category_in_use refusals", async () => {
    const html = await renderHtml(
      <CompetitionForm
        action={noopAction}
        initial={{
          attempt: 1,
          values: {
            ...DEFAULT_FIELDS,
            code: "PAWS27",
            name: "Paws",
            disciplines: ["drawing"],
            ageGroups: [{ label: "Group B", minAge: 9, maxAge: 12 }],
            categories: [{ discipline: "drawing", ageGroup: "Group B" }],
          },
          alert: "An age group with registrations can't be removed.",
          errors: {
            ageGroups:
              "Group A: already has registrations and can't be removed.",
            categories: "Essay (Group A): already in use and can't be removed.",
          },
        }}
        labels={labels}
        vocabulary={vocabulary}
        problemLabel="Problem"
        submit={{ label: labels.save, pending: labels.saving }}
        videoEnabled={false}
      />
    );

    const text = visibleText(html);
    expect(text).toContain("An age group with registrations can't be removed.");
    expect(text).toContain(
      "Group A: already has registrations and can't be removed."
    );
    expect(text).toContain(
      "Essay (Group A): already in use and can't be removed."
    );
  });

  it("renders the optional eligibility textarea with its initial value", async () => {
    const html = await renderHtml(
      <CompetitionForm
        action={noopAction}
        initial={{
          attempt: 0,
          values: {
            ...DEFAULT_FIELDS,
            code: "PAWS27",
            name: "Paws",
            eligibility: "Open to recognised schools across India.",
            categories: [],
          },
          errors: {},
        }}
        labels={labels}
        vocabulary={vocabulary}
        problemLabel="Problem"
        submit={{ label: labels.save, pending: labels.saving }}
        videoEnabled={false}
      />
    );

    expect(html).toContain('name="eligibility"');
    expect(visibleText(html)).toContain("Eligibility (optional)");
    expect(html).toContain("Open to recognised schools across India.");
  });

  it("renders the optional submissions_open datetime input with its hint and initial value", async () => {
    const html = await renderHtml(
      <CompetitionForm
        action={noopAction}
        initial={{
          attempt: 0,
          values: {
            ...DEFAULT_FIELDS,
            code: "PAWS27",
            name: "Paws",
            categories: [],
            keyDates: {
              registration_opens: "2027-01-15T10:00",
              submissions_open: "2027-01-25T09:00",
            },
          },
          errors: {},
        }}
        labels={labels}
        vocabulary={vocabulary}
        problemLabel="Problem"
        submit={{ label: labels.save, pending: labels.saving }}
        videoEnabled={false}
      />
    );

    const text = visibleText(html);
    expect(html).toContain('name="keyDates.submissions_open"');
    expect(html).toContain('value="2027-01-25T09:00"');
    expect(text).toContain("Submissions open (IST)");
    expect(text).toContain(
      "Optional. Leave blank to open submissions when registration opens."
    );
  });
});
