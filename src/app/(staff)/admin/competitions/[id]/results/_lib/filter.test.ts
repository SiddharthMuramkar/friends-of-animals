import { describe, expect, it } from "vitest";
import { parsePrizeStatusFilter, resultsFilterHref } from "./filter";

const COMP_ID = "01938a00-0000-7000-8000-000000002101";

describe("admin results prize filter helpers", () => {
  it("parses known prize fulfillment statuses and ignores unknown values", () => {
    expect(parsePrizeStatusFilter(undefined)).toBeUndefined();
    expect(parsePrizeStatusFilter("")).toBeUndefined();
    expect(parsePrizeStatusFilter("shipped")).toBeUndefined();
    expect(parsePrizeStatusFilter("pending")).toBe("pending");
    expect(parsePrizeStatusFilter("dispatched")).toBe("dispatched");
    expect(parsePrizeStatusFilter("delivered")).toBe("delivered");
    expect(parsePrizeStatusFilter("not_applicable")).toBe("not_applicable");
    expect(parsePrizeStatusFilter(["dispatched", "delivered"])).toBe(
      "dispatched"
    );
  });

  it("builds admin results URLs with optional prizeStatus and done params", () => {
    expect(resultsFilterHref(COMP_ID)).toBe(
      `/admin/competitions/${COMP_ID}/results`
    );
    expect(resultsFilterHref(COMP_ID, "pending")).toBe(
      `/admin/competitions/${COMP_ID}/results?prizeStatus=pending`
    );
    expect(resultsFilterHref(COMP_ID, undefined, "prize_updated")).toBe(
      `/admin/competitions/${COMP_ID}/results?done=prize_updated`
    );
    expect(resultsFilterHref(COMP_ID, "dispatched", "prize_updated")).toBe(
      `/admin/competitions/${COMP_ID}/results?done=prize_updated&prizeStatus=dispatched`
    );
  });
});
