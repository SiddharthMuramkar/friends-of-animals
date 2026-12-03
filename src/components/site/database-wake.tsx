"use client";

import { useEffect } from "react";

/**
 * Asks the server to wake the database, without waiting for the answer.
 * Returns at once; a failure is ignored, as the form's own submit reports
 * any database problem.
 */
export function startDatabaseWake(send: typeof fetch = fetch): void {
  send("/api/wake", {
    method: "POST",
    cache: "no-store",
    // Still sent if the Visitor moves on at once.
    keepalive: true,
  }).catch(() => {});
}

/**
 * The visitor-driven database wake (#324 round 3; owner's option A,
 * 2026-12-03). Put it on a flow page whose first view doesn't read the
 * database: once the page is open in a Visitor's browser, it starts a
 * sleeping Neon compute (about 0.5 to 2.5 s) while the Visitor reads and
 * fills the form, so the first submit doesn't wait for it. One wake per
 * page open: an effect runs only in a mounted page, never for a link
 * prefetch, a crawler or a restored back-forward page, and never again
 * while the page stays open, so it can't keep the database from sleeping.
 */
export function DatabaseWake() {
  useEffect(() => {
    startDatabaseWake();
  }, []);
  return null;
}
