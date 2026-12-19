// The instants a competition runs on. the status changes are scheduled
// from these, so their kinds are the hook it builds on.

import { schoolsTakePart, type Participation } from "./vocabulary";

/** In timeline order. */
export const KEY_DATE_KINDS = [
  "registration_opens",
  "submissions_open",
  "registration_closes",
  "submissions_close",
  "school_round_closes",
] as const;
export type KeyDateKind = (typeof KEY_DATE_KINDS)[number];

export type KeyDates = Partial<Record<KeyDateKind, Date>>;

export type KeyDateProblem =
  | { field: KeyDateKind; code: "required" | "not_applicable" }
  | { field: KeyDateKind; code: "must_follow"; other: KeyDateKind };

/** Key dates that may be omitted when publishing a competition. */
const OPTIONAL_KEY_DATE_KINDS: ReadonlySet<KeyDateKind> = new Set([
  "submissions_open",
]);

/**
 * Each date must come after the earlier one(s) listed; `strict: false` allows
 * the same instant (submissions may open when registration opens, and may
 * close as registration closes).
 */
const ORDER: readonly {
  later: KeyDateKind;
  earlier: KeyDateKind;
  strict: boolean;
}[] = [
  { later: "submissions_open", earlier: "registration_opens", strict: false },
  { later: "registration_closes", earlier: "registration_opens", strict: true },
  { later: "submissions_close", earlier: "registration_closes", strict: false },
  { later: "submissions_close", earlier: "submissions_open", strict: true },
  { later: "school_round_closes", earlier: "submissions_close", strict: true },
];

/** Whether `later` may share the same instant as `earlier` (`>=` vs `>`). */
export function keyDateAllowsSameInstant(
  later: KeyDateKind,
  earlier: KeyDateKind
): boolean {
  const rule = ORDER.find((r) => r.later === later && r.earlier === earlier);
  return rule ? !rule.strict : false;
}

/** What stops these dates from being published, in timeline order. */
export function keyDateProblems(
  dates: KeyDates,
  participation: Participation
): KeyDateProblem[] {
  const schools = schoolsTakePart(participation);
  const problems: KeyDateProblem[] = [];
  for (const kind of KEY_DATE_KINDS) {
    const applies = kind !== "school_round_closes" || schools;
    const at = dates[kind];
    if (!applies) {
      if (at) problems.push({ field: kind, code: "not_applicable" });
      continue;
    }
    if (!at) {
      if (!OPTIONAL_KEY_DATE_KINDS.has(kind)) {
        problems.push({ field: kind, code: "required" });
      }
      continue;
    }
    for (const rule of ORDER) {
      if (rule.later !== kind) continue;
      const before = dates[rule.earlier];
      if (!before) continue;
      const ok = rule.strict
        ? at.getTime() > before.getTime()
        : at.getTime() >= before.getTime();
      if (!ok) {
        problems.push({
          field: kind,
          code: "must_follow",
          other: rule.earlier,
        });
      }
    }
  }
  return problems;
}

/** The dates that are set, in chronological order (ties follow KEY_DATE_KINDS). */
export function orderedKeyDates(
  dates: KeyDates
): { kind: KeyDateKind; at: Date }[] {
  return KEY_DATE_KINDS.flatMap((kind) => {
    const at = dates[kind];
    return at ? [{ kind, at }] : [];
  }).sort(
    (a, b) =>
      a.at.getTime() - b.at.getTime() ||
      KEY_DATE_KINDS.indexOf(a.kind) - KEY_DATE_KINDS.indexOf(b.kind)
  );
}
