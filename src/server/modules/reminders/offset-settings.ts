// The reminder-affecting setting keys. Only these changes trigger a replan.
import type { SettingKey } from "../settings/catalogue";
import type { ReminderOffsetSetting } from "./registry";

export const REMINDER_OFFSET_SETTINGS = [
  "reminders.entrySubmissionDueFirstHours",
  "reminders.entrySubmissionDueSecondHours",
  "reminders.schoolRoundShortlistDueFirstHours",
  "reminders.schoolRoundShortlistDueSecondHours",
  "reminders.eventStartsFirstHours",
  "reminders.eventStartsSecondHours",
  "artwork.dispatchReminderLeadHours",
] as const satisfies readonly ReminderOffsetSetting[];

export function isReminderOffsetSetting(
  key: SettingKey
): key is ReminderOffsetSetting {
  return REMINDER_OFFSET_SETTINGS.some((candidate) => key === candidate);
}
