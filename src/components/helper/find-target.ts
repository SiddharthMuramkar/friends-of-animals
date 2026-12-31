import type { GuideTargetId } from "../../lib/guide-targets";

// Finds a control by its `data-guide` id. Next keeps the last few pages in
// the document, hidden, so most ids are there more than once and only a
// rendered one counts.

export function isRendered(el: Element | null): boolean {
  return (
    el !== null &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === "visible"
  );
}

type Closed = { box: Element; opener: Element | null; open: () => void };

/** What is shut around `el`, the outermost first, and how to open each. */
function shutAround(el: Element): Closed[] {
  const shut: Closed[] = [];
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (box instanceof HTMLDetailsElement && !box.open) {
      const details = box;
      const summary = details.querySelector(":scope > summary");
      if (!summary?.contains(el))
        shut.unshift({
          box,
          opener: summary,
          open: () => {
            details.open = true;
          },
        });
    } else if (box instanceof HTMLDialogElement && !box.open) {
      const dialog = box;
      const opener = document.querySelector<HTMLElement>(
        `[command="show-modal"][commandfor="${CSS.escape(dialog.id)}"]`
      );
      shut.unshift({
        box,
        opener,
        // Closing it gives the focus back to what had it before.
        open: () => {
          opener?.focus({ preventScroll: true });
          dialog.showModal();
        },
      });
    } else if (box.id && !isRendered(box)) {
      // A PhoneDisclosure: only its button knows how to open it.
      const button = document.querySelector<HTMLElement>(
        `[aria-expanded="false"][aria-controls="${CSS.escape(box.id)}"]`
      );
      if (button)
        shut.unshift({ box, opener: button, open: () => button.click() });
    }
  }
  return shut;
}

const matches = (id: GuideTargetId) => [
  ...document.querySelectorAll<HTMLElement>(`[data-guide="${id}"]`),
];

export type FoundTarget = {
  el: HTMLElement;
  /** Others like it are on the page, and nothing says which one is meant. */
  several: boolean;
};

/**
 * The control in front of the person, or null. When a page has several, such
 * as one for each competition, `hash` can name the heading or card of the
 * one that is meant.
 */
export function findTarget(id: GuideTargetId, hash = ""): FoundTarget | null {
  const seen = matches(id).filter(
    (el) => isRendered(el) && shutAround(el).length === 0
  );
  const named = hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
  const card = named?.closest("article, li, section") ?? named;
  const meant = card ? seen.find((el) => card.contains(el)) : undefined;
  const el = meant ?? seen[0];
  return el ? { el, several: meant === undefined && seen.length > 1 } : null;
}

/** When each thing was opened. */
export type Opened = Map<Element, number>;
/** Shut again this soon, it was the page that did it, not the person. */
const SETTLE_MS = 1_500;

/**
 * Opens one more thing that hides the control: a section, a menu or a
 * phone-only panel. Each is opened once, so this never fights someone who
 * closes it again; but a menu once more, if a page still changing shut it.
 * True when it opened something.
 */
export function openTowards(
  id: GuideTargetId,
  opened: Opened,
  now = Date.now()
): boolean {
  for (const el of matches(id)) {
    const next = shutAround(el)[0];
    if (!next || !isRendered(next.opener)) continue;
    const before = opened.get(next.box);
    if (
      before !== undefined &&
      !(next.box instanceof HTMLDialogElement && now - before <= SETTLE_MS)
    )
      continue;
    // The second time counts as long ago: there is no third.
    opened.set(next.box, before === undefined ? now : -Infinity);
    next.open();
    return true;
  }
  return false;
}
