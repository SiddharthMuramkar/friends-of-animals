import { describe, expect, it, vi } from "vitest";

import HurtAnimalPage from "@/app/(public)/hurt-animal/page";
import {
  ANIMAL_HELPLINES,
  ANIMAL_SHORT_CODE,
} from "@/content/awareness/helplines";
import {
  BITE_FIRST_AID,
  HURT_ANIMAL_GROWN_UP,
  HURT_ANIMAL_KID_STEPS,
  HURT_ANIMAL_KINDS,
} from "@/content/awareness/rescue";
import { EMERGENCY_CARDS } from "@/content/help/emergency";
import { contactHref } from "@/lib/contact";
import { renderHtml, visibleText } from "@/test/render";

import { inlineHandlers } from "../../../../scripts/csp-output";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));

const html = await renderHtml(<HurtAnimalPage />);
const text = visibleText(html);

/** The page between one section's id and the next. */
function section(id: string): string {
  const start = html.indexOf(`<section id="${id}"`);
  expect(start, id).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</section>", start));
}

describe("the /hurt-animal page", () => {
  it("puts a person first, above the animal's steps", () => {
    const first = html.indexOf("A person comes first");
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(html.indexOf(HURT_ANIMAL_KINDS[0].steps[0]));
  });

  it("says every step in the page itself, so it works without JavaScript", () => {
    for (const step of [
      ...HURT_ANIMAL_KID_STEPS,
      ...HURT_ANIMAL_KINDS.flatMap(({ steps }) => steps),
      ...HURT_ANIMAL_GROWN_UP.map((s) => s.text),
      ...BITE_FIRST_AID.map((s) => s.text),
      ...EMERGENCY_CARDS.snakebite.steps,
    ])
      expect(text).toContain(step);
    expect(html).not.toContain("<details");
    expect(inlineHandlers(html)).toEqual([]);
  });

  it("links every choice, and the helper's cards, to a section that exists", () => {
    const targets = [...html.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id!);
    expect(targets).toEqual(
      expect.arrayContaining(HURT_ANIMAL_KINDS.map(({ id }) => id as string))
    );
    for (const card of Object.values(EMERGENCY_CARDS)) {
      const [path, id] = (card.href ?? "").split("#");
      if (path === "/hurt-animal" && id) targets.push(id);
    }
    for (const id of targets) expect(html).toContain(`id="${id}"`);
  });

  it("shows each checked number only under the animals it is for", () => {
    for (const { id, helplines } of HURT_ANIMAL_KINDS) {
      const part = section(id);
      for (const line of ANIMAL_HELPLINES)
        // 1962 is every State's farm-animal number, and one State's for all.
        if (line.number !== ANIMAL_SHORT_CODE.number)
          expect(
            part.includes(`href="${contactHref("phone", line.number)}"`),
            `${id}: ${line.name}`
          ).toBe(line.animals === helplines);
    }
  });

  it("never sends a dog or bird to 1962 without saying it may only take farm animals", () => {
    for (const id of ["dog-cat", "bird"])
      expect(visibleText(section(id))).toMatch(
        /1962.*may only take farm animals/
      );
  });

  it("keeps the snakebite advice apart from the wash-the-bite advice", () => {
    expect(visibleText(section("bitten"))).toMatch(/except a snake/);
    expect(visibleText(section("bitten"))).toMatch(/15 minutes/);
    const snake = visibleText(section("snakebite"));
    expect(snake).toMatch(/don’t wash/i);
    expect(snake).not.toMatch(/15 minutes/);
    expect(section("snakebite")).toContain('href="tel:112"');
  });

  it("finds a rescuer with a plain form the browser can send by itself", () => {
    expect(html).toMatch(/<form[^>]*action="\/ngos"[^>]*method="get"/);
    expect(html).toMatch(/<input[^>]*name="pin"/);
    expect(html).toMatch(/<input[^>]*name="radius"[^>]*value="50"/);
  });
});
