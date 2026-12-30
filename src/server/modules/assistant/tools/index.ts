// The helper's tools: the seven reads below and nothing else. Each one is
// written out by hand over the few use cases it needs. The list of use cases
// (`as(actor)`) is never handed over, because it also holds every write and
// every staff read.

import type { AssistantTool } from "../../../ports/assistant-model";
import type { HelperActivity } from "../../../../lib/helper/protocol";
import { findAnimalHelp, showHelpCard } from "./animal-help";
import { competitions } from "./competitions";
import { myStatus } from "./my-status";
import { searchSite } from "./search-site";
import { showMe } from "./show-me";
import type { Desk } from "./toolbox";
import { webSearch } from "./web-search";

export const TOOL_ACTIVITY = {
  searchSite: "reading_site",
  competitions: "reading_site",
  findAnimalHelp: "finding_help",
  myStatus: "checking_account",
  showMe: "reading_site",
  showHelpCard: "finding_help",
  webSearch: "searching_web",
} as const satisfies Record<string, HelperActivity>;

export type ToolName = keyof typeof TOOL_ACTIVITY;

export function toolsFor(desk: Desk): Partial<Record<ToolName, AssistantTool>> {
  const web = desk.ctx.assistantWebSearch;
  return {
    searchSite: searchSite(desk),
    competitions: competitions(desk),
    findAnimalHelp: findAnimalHelp(desk),
    myStatus: myStatus(desk),
    showMe: showMe(desk),
    showHelpCard: showHelpCard(desk),
    ...(web ? { webSearch: webSearch(desk, web) } : {}),
  };
}
