import type { Page, Request, Response } from "@playwright/test";

type Tracker = {
  inFlight: Set<Request>;
  lastChange: number;
};

const trackers = new WeakMap<Page, Tracker>();

/**
 * Passively tracks in-flight requests on `page` so phone specs can wait for
 * background Next.js RSC prefetches to finish before navigating away.
 */
export function trackPageRequests(page: Page): Tracker {
  const existing = trackers.get(page);
  if (existing) return existing;
  const tracker: Tracker = { inFlight: new Set(), lastChange: Date.now() };
  const onRequest = (req: Request) => {
    tracker.inFlight.add(req);
    tracker.lastChange = Date.now();
  };
  const onDone = (req: Request) => {
    tracker.inFlight.delete(req);
    tracker.lastChange = Date.now();
  };
  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  trackers.set(page, tracker);
  return tracker;
}

/**
 * Waits until no requests on `page` have been in flight for `quietMs`.
 *
 * Next.js `partialPrefetching` batches background `?_rsc=` fetches in waves as
 * links enter the viewport. On WebKit, interrupting an in-flight same-origin
 * fetch with `page.goto` emits an aborted-fetch `pageError` (`PlaywrightError`)
 * even though Next.js handles the cancellation. Waiting for network quiet
 * before leaving a page keeps WebKit runs deterministic while preserving the
 * strict unhandled browser-error guard in `support/test.ts`.
 */
export async function waitForNetworkQuiet(
  page: Page,
  quietMs = 300,
  timeoutMs = 10_000
): Promise<void> {
  const tracker = trackPageRequests(page);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (
      tracker.inFlight.size === 0 &&
      Date.now() - tracker.lastChange >= quietMs
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Navigates to `url` after any in-flight requests on the current document have
 * settled.
 */
export async function gotoSettled(
  page: Page,
  url: string
): Promise<Response | null> {
  const tracker = trackPageRequests(page);
  if (page.url() !== "about:blank") {
    await waitForNetworkQuiet(page);
  }
  const response = await page.goto(url);
  for (const req of [...tracker.inFlight]) {
    if (req.frame().isDetached()) tracker.inFlight.delete(req);
  }
  return response;
}
