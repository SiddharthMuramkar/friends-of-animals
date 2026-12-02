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
    };
    measure(header.getBoundingClientRect().height);
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize ?? header.offsetHeight;
      measure(height);
    });
    observer.observe(header);
    return () => {
      observer.disconnect();
      if (measuredHeader === header) {
        measuredHeader = null;
        root.style.removeProperty("--header-height");
      }
    };
  }, []);

  return <span ref={ref} hidden />;
}
