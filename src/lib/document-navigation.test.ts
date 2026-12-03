import { describe, expect, it } from "vitest";

import {
  crossesDirectoryBoundary,
  neverPrefetched,
  requiresDocumentNavigation,
} from "./document-navigation";

describe("directory document boundary", () => {
  it.each([
    ["/", "/ngos"],
    ["/ngos", "/"],
    ["/ngos/", "/ngos/seed-paws-trust"],
    ["/ngos/register", "/ngos"],
  ])("requires a document navigation from %s to %s", (from, to) => {
    expect(crossesDirectoryBoundary(from, to)).toBe(true);
  });
  it.each([
    ["/ngos", "/ngos"],
    ["/ngos/", "/ngos"],
    ["/ngos/seed-paws-trust", "/adopt"],
    ["/about", "/contact"],
  ])("permits a client navigation from %s to %s", (from, to) => {
    expect(crossesDirectoryBoundary(from, to)).toBe(false);
  });
});

describe("staff home document boundary", () => {
  it.each([
    ["/dashboard", "/admin"],
    ["/account/sessions", "/admin"],
    ["/dashboard", "/admin/"],
  ])(
    "does not reuse a pre-factor client tree when opening the admin home from %s to %s",
    (from, to) => expect(requiresDocumentNavigation(from, to)).toBe(true)
  );
  it.each([
    ["/admin/reports", "/admin"],
    ["/admin", "/admin/reports"],
    ["/dashboard", "/dashboard"],
  ])(
    "keeps client navigation inside the staff area or other pages from %s to %s",
    (from, to) => expect(requiresDocumentNavigation(from, to)).toBe(false)
  );
});

describe("links that are never prefetched", () => {
  it.each([
    "/gallery",
    "/gallery/some-entry",
    "/gallery-report?entry=1",
    // An open form's document links are re-prefetched while it sits idle,
    // and the route's prefetch reads the session: an idle tab kept the
    // database awake (#324).
    "/documents/privacy-notice/1",
    "/documents/competition-terms/2",
  ])("never prefetches %s", (href) => {
    expect(neverPrefetched(href)).toBe(true);
  });
  it.each([
    "/",
    "/donate",
    "/competitions/neighbours",
    "/documentsx",
    "/about",
  ])("prefetches %s as usual", (href) => {
    expect(neverPrefetched(href)).toBe(false);
  });
});
