import { describe, expect, it, vi } from "vitest";

import ClassPackPage from "@/app/(public)/schools/class-pack/page";
import { messages } from "@/i18n/messages";
import { renderHtml, visibleText } from "@/test/render";

import { inlineHandlers } from "../../../../../scripts/csp-output";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));

const { plan, sheet, parents } = messages.classPack;
const html = await renderHtml(<ClassPackPage />);
const text = visibleText(html);

describe("the /schools/class-pack page", () => {
  it("has the four sheets, each on paper of its own after the plan", () => {
    for (const id of ["plan", "sheet", "poster", "parents"]) {
      expect(html).toContain(`href="#${id}"`);
      const tag = new RegExp(`<section[^>]*id="${id}"[^>]*>`).exec(html)?.[0];
      expect(tag, id).toBeDefined();
      expect(tag!.includes("break-before-page"), id).toBe(id !== "plan");
    }
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("fills 30 minutes without a gap or an overlap", () => {
    const times = [...text.matchAll(/(\d+) to (\d+) minutes/g)].map(
      ([, from, to]) => [Number(from), Number(to)] as const
    );
    expect(times).toHaveLength(Object.keys(plan.parts).length);
    expect(times[0]?.[0]).toBe(0);
    expect(times.at(-1)?.[1]).toBe(30);
    times.slice(1).forEach(([from], i) => expect(from).toBe(times[i]?.[1]));
  });

  it("claims awareness only, and no approval", () => {
    expect(text).toContain("can’t promise that nobody will be bitten");
    expect(text).toMatch(
      /not one CBSE or the Animal Welfare Board has checked or approved/
    );
  });

  it("tells children that a snakebite is not washed", () => {
    expect(plan.parts.bite.say).toMatch(/15 minutes.*snakebite.*don’t wash/s);
  });

  it("asks parents only for what the student form needs", () => {
    for (const item of [...parents.must, ...parents.maybe])
      expect(text).toContain(item);
    expect(text).toContain("We don’t need home addresses, Aadhaar numbers");
    expect(text).toMatch(/privacy policy is at [^ ]+\/privacy\./);
  });

  it("gives each question on the worksheet an answer", () => {
    for (const word of ["tree", "soap", "15", "grown-up"]) {
      expect(sheet.words).toContain(word);
      expect(plan.answers).toContain(word);
    }
    expect(sheet.gaps.join("").match(/_{4,}/g)).toHaveLength(4);
  });
});
