import common from "../../../messages/en-IN/common.json";
import copy from "../../../messages/en-IN/helper.json";
import type { GuideTargetId } from "../../lib/guide-targets";

// The helper's own words. Its code loads only for people it is shown to, so
// the file is imported here instead of being sent down as props.
export const words = copy.helper;
export const readAloudWords = {
  ...common.common.readAloud,
  group: words.panel.readAloud,
};

/** Puts values into a message's {placeholders}. */
export function fill(
  message: string,
  values: Record<string, string | number>
): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, String(value)),
    message
  );
}

/** The words `targets`, `show` or `directions` has for a control. */
export function targetWords(
  set: "targets" | "show" | "directions",
  id: GuideTargetId
): string {
  const [group = "", name = ""] = id.split(".");
  const groups: Record<string, Record<string, string>> = words[set];
  return groups[group]?.[name] ?? "";
}
