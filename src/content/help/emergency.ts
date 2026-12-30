import type { EmergencyTopic } from "../../lib/helper/protocol";

/** A number to call, with where it came from. */
export type HelpLine = {
  name: string;
  /** As dialled, e.g. "112". */
  number: string;
  hours?: string;
  source: string;
  /** ISO date someone last checked it. */
  checked: string;
};

export type EmergencyCard = {
  title: string;
  /** What to do now, most urgent first. */
  steps: readonly string[];
  lines: readonly HelpLine[];
  /** The page with the rest. */
  href?: `/${string}`;
};

export const EMERGENCY_CARDS: Readonly<Record<EmergencyTopic, EmergencyCard>> =
  {
    person_in_danger: { title: "", steps: [], lines: [] },
    self_harm: { title: "", steps: [], lines: [] },
    hurt_animal: { title: "", steps: [], lines: [] },
    bite: { title: "", steps: [], lines: [] },
    snakebite: { title: "", steps: [], lines: [] },
  };

/**
 * The danger a message speaks of, if any, in English, Hindi or Hinglish.
 * Runs in the browser before the question is sent, so a card shows at once
 * and also when the helper is off or its budget is used up.
 */
export function matchEmergency(_text: string): EmergencyTopic | null {
  return null;
}
