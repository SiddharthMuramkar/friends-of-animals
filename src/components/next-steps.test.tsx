import { expect, it, vi } from "vitest";

import type { NextStep } from "@/server/modules/next-steps";
import { NEXT_STEP_CODES } from "@/server/modules/next-steps/domain/next-steps";
import { renderHtml, visibleText } from "@/test/render";

import { NextStepsView } from "./next-steps";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const step = (
  code: NextStep["code"],
  extra: Partial<NextStep> = {}
): NextStep => ({ code, href: `/${code}`, waiting: false, ...extra });

const html = (steps: NextStep[] | null) =>
  renderHtml(<NextStepsView steps={steps} />);

/** The links in order, as a screen reader lists them. */
const links = (page: string) =>
  [...page.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href);

it("shows one main step with its button, then the rest and what is only waiting", async () => {
  const page = await html([
    step("confirm_students", {
      count: 12,
      dueAt: new Date("2027-01-15T18:29:00Z"),
    }),
    step("enter_competition"),
    step("listing_checking", { waiting: true }),
  ]);
  expect(links(page)).toEqual([
    "/confirm_students",
    "/enter_competition",
    "/listing_checking",
  ]);
  const text = visibleText(page);
  expect(text).toContain("12 students not confirmed yet");
  expect(text).toMatch(/Last date: 15 January 2027 at 11:59 pm IST/);
  expect(text.indexOf("Open your students' page")).toBeLessThan(
    text.indexOf("Also for you")
  );
  expect(text).toContain("You only need to wait for these");
});

it("says calmly that a school is being checked when that is all there is", async () => {
  const text = visibleText(
    await html([step("school_checking", { waiting: true })])
  );
  expect(text).toContain("Your school is being checked");
  expect(text).toContain("There's nothing for you to do.");
  expect(text).not.toContain("You only need to wait for these");
});

it("asks a new account what it would like to do, with no choice pushed", async () => {
  const page = await html([step("register_school"), step("find_competition")]);
  expect(links(page)).toEqual(["/register_school", "/find_competition"]);
  expect(visibleText(page)).toContain("What would you like to do?");
  expect(visibleText(page)).toContain("Our team checks it before");
});

it("says when there is nothing to do, and never says so when it couldn't look", async () => {
  expect(visibleText(await html([]))).toContain("Nothing to do right now");
  const failed = visibleText(await html(null));
  expect(failed).toContain("We couldn't check your next step");
  expect(failed).not.toContain("Nothing to do");
});

it("has words for every step, with and without a count and a date", async () => {
  for (const code of NEXT_STEP_CODES) {
    for (const extra of [{}, { count: 2, dueAt: new Date() }]) {
      const text = visibleText(await html([step(code, extra)]));
      expect(text).not.toContain("nextSteps.");
      expect(text).not.toMatch(/[{}]/);
    }
  }
});
