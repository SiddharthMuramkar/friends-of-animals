import { z } from "zod";

import { REMINDER_OFFSET_SETTINGS } from "../modules/reminders/offset-settings";

// Only scheduling IDs, dates, enum keys and page/phase numbers. Cursor
// payloads stay in Postgres; provider messages never contain them.
export const nightlyPayload = z.object({
  occurrence: z.iso.datetime(),
  runId: z.uuid(),
  phase: z.int().nonnegative(),
  after: z.uuid().optional(),
  anchor: z.iso.datetime().optional(),
  purgeId: z.uuid().optional(),
  dryRun: z.boolean().optional(),
  offsetKey: z.enum(REMINDER_OFFSET_SETTINGS).optional(),
});
export type NightlyPayload = z.infer<typeof nightlyPayload>;
