"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Moves focus to what a form's answer from the server is about: the first
 * field it marks invalid, else its alert, else the field called `next` (for
 * a form that starts again empty). On a phone the message is often off the
 * screen, and a screen reader stays on the button that was pressed. Never on
 * the first render: only a new `answer` moves focus.
 *
 * Give the ref to the <form>, and its FormAlert `tabIndex={-1}`.
 */
export function useAnswerFocus(
  answer: unknown,
  next?: string
): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  const seen = useRef(answer);
  useEffect(() => {
    if (seen.current === answer) return;
    seen.current = answer;
    const find = (selector: string) =>
      form.current?.querySelector<HTMLElement>(selector);
    const invalid = find('[aria-invalid="true"]');
    // A group of radio buttons is marked as a whole; its first takes focus.
    (
      (invalid?.matches("fieldset")
        ? invalid.querySelector("input")
        : invalid) ??
      find('[role="alert"]') ??
      (next ? find(`[name="${next}"]`) : null)
    )?.focus();
  }, [answer, next]);
  return form;
}
