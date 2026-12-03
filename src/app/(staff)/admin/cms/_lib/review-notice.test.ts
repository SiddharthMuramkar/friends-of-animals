import { describe, expect, it } from "vitest";

import { reviewNoticeOf } from "./review-notice";

describe("reviewNoticeOf", () => {
  it("reads a recorded review and a refusal from the redirect", () => {
    expect(
      reviewNoticeOf({ review: "recorded", page: "privacy", t: "a1" })
    ).toEqual({ page: "privacy", reason: "recorded", done: true, key: "a1" });
    expect(
      reviewNoticeOf({ review: "not_shown", page: "refunds", t: "a2" })
    ).toEqual({ page: "refunds", reason: "not_shown", done: false, key: "a2" });
  });

  it("ignores anything it doesn't recognise", () => {
    expect(reviewNoticeOf({})).toBeNull();
    expect(reviewNoticeOf({ review: "recorded", page: "home" })).toBeNull();
    expect(reviewNoticeOf({ review: "<script>", page: "terms" })).toBeNull();
  });
});
