// The helper's model and web search for tests. The model plays a script
// through the real loop (src/server/ports/assistant-model-loop.ts) and keeps
// what it was sent, so a test can read the prompt, the tools offered and
// every tool result as the model saw them.

import type {
  AssistantModel,
  AssistantRun,
} from "@/server/ports/assistant-model";
import {
  scriptedLanguageModel,
  type FakeStep,
} from "@/server/ports/assistant-model-fake";
import type {
  AssistantWebSearch,
  WebSearchHit,
} from "@/server/ports/assistant-web-search";

export type ScriptedStep = FakeStep | ((call: number) => FakeStep);

export class FakeAssistantModel implements AssistantModel {
  ready = true;
  /** One entry for each question. */
  readonly runs: AssistantRun[] = [];
  /** One entry for each call to the model, as the provider would get it. */
  readonly calls: { prompt: string; toolChoice: string; tools: string[] }[] =
    [];
  #script: ScriptedStep[] = [];

  /** The next steps, in order; an unscripted step answers "Okay." */
  script(...steps: ScriptedStep[]): void {
    this.#script.push(...steps);
  }

  async *answer(run: AssistantRun) {
    this.runs.push(run);
    const { runAssistantLoop } =
      await import("@/server/ports/assistant-model-loop");
    yield* runAssistantLoop(
      scriptedLanguageModel((options, call) => {
        this.calls.push({
          prompt: JSON.stringify(options.prompt),
          toolChoice: options.toolChoice?.type ?? "auto",
          tools: (options.tools ?? []).map(({ name }) => name),
        });
        const step = this.#script.shift() ?? { text: "Okay." };
        return typeof step === "function" ? step(call) : step;
      }),
      run
    );
  }
}

export class FakeWebSearch implements AssistantWebSearch {
  /** Every query, exactly as it would leave the site. */
  readonly queries: string[] = [];
  hits: WebSearchHit[] = [];
  error: unknown;

  async search(query: string): Promise<WebSearchHit[]> {
    this.queries.push(query);
    if (this.error !== undefined) throw this.error;
    return this.hits;
  }
}
