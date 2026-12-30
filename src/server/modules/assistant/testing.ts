// Steps the helper's tests share. Test files only.

import { eq } from "drizzle-orm";

import type { HelperEvent } from "@/lib/helper/protocol";
import type { Actor } from "@/server/actor";
import type { AppDb } from "@/server/db/app-db";
import { assistantUsage } from "@/server/db/schema";
import type { Harness } from "@/test/harness";

/** Asks one question and waits for the whole answer. */
export async function ask(
  h: Pick<Harness, "as">,
  actor: Actor,
  message: string,
  path = "/"
) {
  const asked = await h.as(actor).askHelper({ message, path });
  if (!asked.ok) throw new Error(`Refused: ${asked.error}`);
  const events: HelperEvent[] = [];
  await asked.run((event) => events.push(event));
  const last = events.at(-1);
  if (last?.type !== "done") throw new Error("The answer never ended");
  return { events, outcome: last.outcome, answer: last.answer };
}

/** What every question cost, oldest first. */
export async function usageOf(h: { db: AppDb }, actor: Actor) {
  if (actor.kind !== "user") throw new Error("Needs a signed-in user");
  return h.db
    .select()
    .from(assistantUsage)
    .where(eq(assistantUsage.userId, actor.userId))
    .orderBy(assistantUsage.startedAt, assistantUsage.id);
}

/** What the model reads back from one call to a tool, and the cards shown. */
export async function useTool(
  h: Harness,
  actor: Actor,
  name: string,
  input: unknown
) {
  h.assistantModel.script({ tools: [{ name, input }] }, { text: "Okay." });
  const { answer } = await ask(h, actor, "Please look");
  const prompt = JSON.parse(h.assistantModel.calls.at(-1)?.prompt ?? "[]") as {
    role: string;
    content: { output?: { type: string; value: unknown } }[];
  }[];
  const output = prompt.findLast(({ role }) => role === "tool")?.content[0]
    ?.output;
  return {
    // Our tools answer in JSON; a refused input comes back as plain words.
    result:
      output?.type === "text"
        ? (JSON.parse(String(output.value)) as unknown)
        : output?.value,
    cards: answer.cards,
  };
}
