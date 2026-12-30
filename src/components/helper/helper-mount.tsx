"use client";

import { type ComponentType, lazy, type ReactNode, Suspense } from "react";

// Next sends every client component of a layout to every visitor of it,
// rendered or not, so this file holds nothing but the import: the helper's
// own code is fetched only by people it is shown to (SPEC §13.2). If it
// can't be, the page goes on without the helper.
const HelperLauncher = lazy<ComponentType<{ bird: ReactNode }>>(() =>
  import("./helper-launcher").catch(() => ({ default: () => null }))
);

export function HelperMount({ bird }: { bird: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <HelperLauncher bird={bird} />
    </Suspense>
  );
}
