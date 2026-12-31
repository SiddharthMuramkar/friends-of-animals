import { beforeEach, describe, expect, it } from "vitest";

import type { InstantTopic } from "@/lib/helper/protocol";
import { messages } from "@/i18n/messages";
import type { Actor } from "@/server/actor";
import {
  assistantChat,
  assistantTopicDay,
  assistantUsage,
} from "@/server/db/schema";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { schoolWithStudents } from "@/server/modules/payments/testing";
import { openCompetition } from "@/server/modules/registration/testing";
import { seedInstitution } from "@/test/institutions";
import { createHarness, type Harness } from "@/test/harness";

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
  await h.settings.set("assistant.access", "everyone");
});

async function answerTo(actor: Actor, topic: InstantTopic) {
  const read = await h.as(actor).answerAtOnce({ topic });
  if (!read.ok) throw new Error(read.error);
  return read.answer;
}
const member = async () => h.signIn(await h.seed.member());

describe("answers at once", () => {
  it("cost nothing, call no model and keep nothing", async () => {
    // Even with the budget gone.
    await h.settings.set("assistant.monthlyBudgetDollars", 1);
    const actor = await member();
    for (const topic of [
      "next_step",
      "school_status",
      "dates",
      "hurt_animal",
      "which_model",
    ] as const) {
      const { text } = await answerTo(actor, topic);
      expect(text.length, topic).toBeGreaterThan(20);
    }
    expect(h.assistantModel.runs).toEqual([]);
    for (const table of [assistantUsage, assistantChat, assistantTopicDay]) {
      expect(await h.db.select().from(table)).toEqual([]);
    }
  });

  it("say which model she is", async () => {
    const { text } = await answerTo(await member(), "which_model");
    expect(text).toContain("Kimi K3.1 Pro");
    expect(text).toContain("max");
  });

  it("show the hurt-animal card and the way to a rescuer", async () => {
    expect((await answerTo(await member(), "hurt_animal")).cards).toEqual([
      { kind: "emergency", topic: "hurt_animal" },
      { kind: "show", target: "ngo.search", href: "/ngos" },
    ]);
  });

  it("list the dates still to come, in Indian time", async () => {
    const actor = await member();
    expect((await answerTo(actor, "dates")).text).toContain(
      messages.helperAnswers.instant.dates.none
    );
    const name = "Kinder Skies";
    await openCompetition(h, { name });
    const { text, cards } = await answerTo(actor, "dates");
    expect(text).toContain(name);
    expect(text).toMatch(/2027/);
    expect(cards[0]).toMatchObject({ kind: "page", label: name });
  });

  it("offer someone new their choices, not steps in a row", async () => {
    const { text, cards } = await answerTo(await member(), "next_step");
    expect(text).toBe(messages.helperAnswers.instant.nextStep.starts);
    expect(cards.length).toBeGreaterThan(1);
    // Each opens the page at its top: no arrow past an empty form.
    expect(cards).toEqual(
      cards.map(() => expect.objectContaining({ kind: "page" }))
    );
    expect(cards[0]).toMatchObject({ href: "/institutions/register" });
  });

  it("put a coordinator's own last dates before everyone's", async () => {
    const school = await schoolWithStudents(h, { students: 2 });
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);
    const { text } = await answerTo(school.coordinator.actor, "dates");
    const own = text.indexOf(messages.helperAnswers.instant.dates.own);
    expect(own).toBe(0);
    expect(text.indexOf("Paws on the Pavement:")).toBeGreaterThan(own);
  });

  it("say so when more competitions have dates than it lists", async () => {
    for (const name of ["One", "Two", "Three"])
      await openCompetition(h, { name });
    const { text, cards } = await answerTo(await member(), "dates");
    expect(text).toContain(messages.helperAnswers.instant.dates.more);
    expect(cards.at(-1)).toMatchObject({ href: "/competitions" });
  });

  it("tell a teacher how far the school is and what is open to it", async () => {
    const school = await schoolWithStudents(h, { students: 2 });
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);
    const { text, cards } = await answerTo(
      school.coordinator.actor,
      "school_status"
    );
    expect(text).toContain("Test School");
    expect(text).toContain("Paws on the Pavement");
    expect(text).toMatch(/2/);
    expect(text).toMatch(/₹/);
    expect(text).not.toMatch(/Rao|Student A/);
    expect(cards).toEqual([
      expect.objectContaining({
        kind: "page",
        href: expect.stringContaining(school.reference),
      }),
    ]);
  });

  it("tell a teacher whose students still wait in a free competition", async () => {
    const school = await schoolWithStudents(h, { feePaise: 0n });
    const { text } = await answerTo(school.coordinator.actor, "school_status");
    expect(text).toContain(
      "It is free, but 2 students still need to be confirmed."
    );
    expect(text).not.toMatch(/₹/);
  });

  it("point a teacher without a school, or with one being checked, the right way", async () => {
    expect((await answerTo(await member(), "school_status")).cards).toEqual([
      { kind: "show", target: "school.register", href: "/schools" },
    ]);
    const { admin } = await seedInstitution(h, {
      status: "pending_verification",
      name: "New School",
    });
    const { text } = await answerTo(await h.signIn(admin), "school_status");
    expect(text).toContain("New School");
  });

  it("refuse a topic that isn't on the list", async () => {
    expect(
      await h.as(await member()).answerAtOnce({ topic: "salary" })
    ).toEqual({ ok: false, error: "invalid" });
  });
});
