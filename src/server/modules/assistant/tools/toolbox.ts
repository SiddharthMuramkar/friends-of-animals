// What every tool of the helper shares. A tool reads, never writes; it
// returns only fields named in its own code; and it can't hand the model
// more than one question may cost.

import type { z } from "zod";

import type { SiteCapabilities } from "../../../../content/help/types";
import { DomainError, errorSummaryForLogs } from "../../../errors";
import type { Actor } from "../../../actor";
import type { AssistantTool } from "../../../ports/assistant-model";
import type { UseCaseContext } from "../../../use-cases";
import { TOOL_TEXT_LIMIT } from "../domain/money";
import type { Findings } from "../reply";

/** One question's reading. */
export type Desk = {
  /** As the person who asks. */
  ctx: UseCaseContext;
  open: SiteCapabilities;
  findings: Findings;
  signal: AbortSignal;
  /** Letters the tools may still add to the prompt. */
  lettersLeft: number;
  /** Calls to any tool so far. */
  calls: number;
  webSearches: number;
};

export function newDesk(
  from: Pick<Desk, "ctx" | "open" | "findings" | "signal">
): Desk {
  return { ...from, lettersLeft: TOOL_TEXT_LIMIT, calls: 0, webSearches: 0 };
}

const VISITOR: Actor = { kind: "visitor", meta: { ip: "", userAgent: "" } };

/** Public content is read as a stranger, whatever roles the person has. */
export const asVisitor = (ctx: UseCaseContext): UseCaseContext => ({
  ...ctx,
  actor: VISITOR,
});

/** Far more than a good answer needs; the model can ask for many at once. */
const MAX_CALLS = 16;
/** One tool's answer at most. */
const ANSWER_LIMIT = 6000;

const NOT_ALLOWED =
  "This person can't see that on this site. Say so kindly and say who can.";
const BROKEN =
  "This couldn't be read just now. Say so, and name the page where they can look.";
const ENOUGH =
  "You have read enough for one question. Answer with what you have.";

/** `tool` with its input checked, its failures explained and its size held. */
export function defineTool<Input>(
  desk: Desk,
  tool: {
    description: string;
    input: z.ZodType<Input>;
    run(input: Input): Promise<unknown>;
  }
): AssistantTool {
  return {
    description: tool.description,
    input: tool.input,
    async run(input) {
      const parsed = tool.input.safeParse(input);
      if (!parsed.success) return { problem: "Not a valid request." };
      desk.calls += 1;
      if (desk.calls > MAX_CALLS || desk.lettersLeft <= 0) {
        return { problem: ENOUGH };
      }
      let text: string;
      try {
        text = JSON.stringify(await tool.run(parsed.data));
      } catch (error) {
        if (error instanceof DomainError) return { problem: NOT_ALLOWED };
        console.error(`Helper: a tool failed: ${errorSummaryForLogs(error)}`);
        return { problem: BROKEN };
      }
      const limit = Math.min(ANSWER_LIMIT, desk.lettersLeft);
      desk.lettersLeft -= Math.min(text.length, limit);
      return text.length > limit ? `${text.slice(0, limit)}… (cut)` : text;
    },
  };
}

/** Lets an answer point at a page of ours; returns the name to use for it. */
export function offerPage(desk: Desk, href: string, label: string): string {
  desk.findings.pages.set(href, { href, label });
  return href;
}

/**
 * The same for a page whose address says which school or entry it is: the
 * model gets a short name, never the address.
 */
export function offerOwnPage(desk: Desk, href: string, label: string): string {
  const { pages } = desk.findings;
  for (const [name, page] of pages) if (page.href === href) return name;
  const name = `my-page-${pages.size + 1}`;
  pages.set(name, { href, label });
  return name;
}
