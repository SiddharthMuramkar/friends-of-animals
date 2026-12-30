import { expect, it } from "vitest";

import { assistantTopicDay } from "@/server/db/schema";
import { createHarness } from "@/test/harness";

import { ask, usageOf } from "./testing";

it("adds up what the helper cost and what it was asked, for a super admin", async () => {
  const h = await createHarness();
  const admin = await h.signIn(await h.seed.superAdmin());
  const report = async () => h.as(admin).helperReport();

  expect(await report()).toBeNull();

  await h.settings.set("assistant.access", "everyone");
  expect(await report()).toEqual({
    monthMicroUsd: 0,
    todayMicroUsd: 0,
    answers: null,
    topics: [],
  });

  const actor = await h.signIn(await h.seed.member());
  h.assistantModel.script({ text: "Open the page.\n[topic:fees]" });
  await ask(h, actor, "How do I pay?");
  h.assistantModel.script({ text: "I'm not sure.\n[topic:fees unanswered]" });
  await ask(h, actor, "Can I pay by cheque?");
  await h.as(actor).rateHelperAnswer({ helpful: false });
  // Too long ago to say anything about now.
  await h.db.insert(assistantTopicDay).values({
    day: "2020-01-01",
    topic: "dates",
    result: "answered",
    count: 9,
  });

  const costs = (await usageOf(h, actor)).map((row) => row.costMicroUsd);
  const spent = costs.reduce((sum, cost) => sum + cost, 0);
  expect(spent).toBeGreaterThan(0);
  expect(await report()).toEqual({
    monthMicroUsd: spent,
    todayMicroUsd: spent,
    answers: {
      count: 2,
      averageMicroUsd: spent / 2,
      mostMicroUsd: Math.max(...costs),
    },
    topics: [
      { topic: "fees", answered: 1, unanswered: 1, helpful: 0, unhelpful: 1 },
    ],
  });
});

it("is for a super admin only", async () => {
  const h = await createHarness();
  await h.settings.set("assistant.access", "everyone");
  const member = await h.signIn(await h.seed.member());
  await expect(h.as(member).helperReport()).rejects.toMatchObject({
    code: "forbidden",
  });
});
