"use client";

import { lazy, Suspense } from "react";

// Next sends every client component of a layout to every visitor of it,
// rendered or not, so this file holds nothing but the import: the helper's
// own code is fetched only by people it is shown to (SPEC §13.2).
const HelperLauncher = lazy(() => import("./helper-launcher"));

export function HelperMount() {
  return (
    <Suspense fallback={null}>
      <HelperLauncher />
    </Suspense>
  );
}
