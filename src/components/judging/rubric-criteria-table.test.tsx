import { describe, expect, it } from "vitest";

import { renderHtml } from "@/test/render";

import { RubricCriteriaTable } from "./rubric-criteria-table";

describe("<RubricCriteriaTable>", () => {
  it("renders a single semantic table with mobile stacked-card classes, localized inline labels and print restoration", async () => {
    const html = await renderHtml(
      <RubricCriteriaTable
        id="rubric-test"
        caption="Criteria for testing"
        headings={{
          label: "Part",
          description: "Details",
          weight: "Share",
          scores: "Marks",
        }}
        rows={[
          {
            label: "Theme",
            description: "Shows kindness to an animal.",
            weight: "60%",
            scores: "0 to 10",
          },
        ]}
      />
    );

    expect(html.match(/<table\b/g)).toHaveLength(1);
    expect(html).toContain("sm:min-w-xl");
    expect(html).not.toMatch(/class="[^"]*(?<!sm:)min-w-xl/);
    expect(html).toMatch(/<thead[^>]*class="[^"]*max-sm:sr-only[^"]*"/);
    expect(html).toMatch(/<thead[^>]*class="[^"]*print:not-sr-only[^"]*"/);
    expect(html).toMatch(/<tbody[^>]*class="[^"]*max-sm:block[^"]*"/);
    expect(html).toMatch(
      /<tr[^>]*class="[^"]*max-sm:grid[^"]*max-sm:grid-cols-2[^"]*"/
    );
    expect(html).toMatch(
      /<th[^>]*scope="row"[^>]*class="[^"]*max-sm:col-span-2[^"]*"/
    );
    // Inline mobile labels come from the translated headings prop, not hardcoded copy.
    expect(html).toMatch(
      /<span[^>]*class="[^"]*sm:hidden[^"]*"[^>]*>Share<\/span>[\s\S]*?60%/
    );
    expect(html).toMatch(
      /<span[^>]*class="[^"]*sm:hidden[^"]*"[^>]*>Marks<\/span>[\s\S]*?0 to 10/
    );
  });
});
