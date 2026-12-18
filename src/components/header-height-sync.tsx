"use client";

import { useEffect, useRef } from "react";

// Route groups can retain a previous header in a hidden Activity. Only the
// currently rendered header owns the shared offset.
let measuredHeader: HTMLElement | null = null;

// Large text can wrap the header far past the --header-height default in
// globals.css, which breaks sticky offsets and scroll-padding. Track the real
// height on <html>; the CSS default stays as the pre-hydration fallback.
export function HeaderHeightSync() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const header = ref.current?.closest("header");
    if (!header) return;
    const root = document.documentElement;
    const measure = (height: number) => {
      if (height <= 0 || header.getClientRects().length === 0) return;
      measuredHeader = header;
      root.style.setProperty("--header-height", `${height}px`);
      const unpinned =
        window.innerHeight > 0 && height > window.innerHeight * 0.25;
      if (unpinned) {
        root.setAttribute("data-header-unpinned", "");
      } else {
        root.removeAttribute("data-header-unpinned");
      }
    };
    const update = () => measure(header.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize ?? header.offsetHeight;
      measure(height);
    });
    observer.observe(header);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      if (measuredHeader === header) {
        measuredHeader = null;
        root.style.removeProperty("--header-height");
        root.removeAttribute("data-header-unpinned");
      }
    };
  }, []);

  return <span ref={ref} hidden />;
}
