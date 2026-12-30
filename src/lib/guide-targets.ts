// The controls the helper can point at. A control carries its id as
// `data-guide`; the helper's model may only name an id from this list, and
// the words shown come from `helper.targets.<id>`, so text it read somewhere
// can't make it point at anything else (guide-targets.test.ts checks that
// both sides exist).
//
// Never list a control that pays, consents, submits an entry for good,
// deletes or withdraws: the person finds those themselves.

export type GuideTarget = {
  /** The page the control is on, as its route template. */
  route: `/${string}`;
};

export const GUIDE_TARGETS = {
  /** Sends a teacher to the school form. */
  "school.register": { route: "/schools" },
  /** The school form's own button. */
  "school.send": { route: "/institutions/register" },
  /** Registers the school for a competition. */
  "competition.enter": { route: "/institution/competitions" },
  "student.add": { route: "/institution/registrations/[ref]" },
  "student.import": { route: "/institution/registrations/[ref]" },
  /** The link to the fees page, not the payment itself. */
  "fees.open": { route: "/institution/registrations/[ref]" },
  /** Opens the form where work is chosen, not the final submission. */
  "entry.choose": { route: "/participant" },
  /** An adult registers themselves. */
  "participant.register": { route: "/competitions/[slug]" },
  "ngo.search": { route: "/ngos" },
  /** Leads to the form where a group asks to be listed. */
  "ngo.register": { route: "/ngos" },
  /** On every page of the workspace, behind its menu on a phone. */
  "menu.dashboard": { route: "/dashboard" },
} as const satisfies Record<string, GuideTarget>;

export type GuideTargetId = keyof typeof GUIDE_TARGETS;

export const GUIDE_TARGET_IDS = Object.keys(GUIDE_TARGETS) as GuideTargetId[];

export function isGuideTargetId(value: string): value is GuideTargetId {
  return Object.hasOwn(GUIDE_TARGETS, value);
}
