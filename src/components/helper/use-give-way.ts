import { type RefObject, useEffect } from "react";

/**
 * Calls `onCovered` when the focus lands on something of the page that `over`
 * hides: whoever goes on with the keyboard must see where they are.
 */
export function useGiveWay(
  over: RefObject<HTMLElement | null>,
  onCovered: () => void,
  except: HTMLElement | null = null
) {
  useEffect(() => {
    function onFocus(event: FocusEvent) {
      const el = event.target;
      if (!(el instanceof Element) || el === except) return;
      if (over.current?.contains(el)) return;
      // The browser scrolls it into view first.
      requestAnimationFrame(() => {
        const top = over.current?.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        if (
          top &&
          document.activeElement === el &&
          box.left < top.right &&
          box.right > top.left &&
          box.top < top.bottom &&
          box.bottom > top.top
        )
          onCovered();
      });
    }
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [over, onCovered, except]);
}
