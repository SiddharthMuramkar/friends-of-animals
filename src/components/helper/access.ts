import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { as } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import {
  ASSISTANT_ACCESS_TAG,
  type AssistantAccess,
} from "@/server/modules/assistant/access";
import {
  FAILED_READ_SHELL_LIFE,
  PUBLIC_READER,
} from "@/server/modules/cms/cached";

/**
 * Who the helper is open to, cached until the setting changes, so a page
 * view costs no database read. A failed read hides the helper and is
 * retried soon.
 */
export async function loadAssistantAccess(): Promise<AssistantAccess> {
  "use cache";
  cacheTag(ASSISTANT_ACCESS_TAG);
  try {
    const access = await as(PUBLIC_READER).assistantAccess();
    cacheLife("hours");
    return access;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `Helper: could not read assistant.access: ${errorSummaryForLogs(error)}`
    );
    cacheLife(FAILED_READ_SHELL_LIFE);
    return "off";
  }
}
