import { expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import { pageLabel, routeTemplateOf } from "./place";

it.each([
  ["/", "/"],
  ["/ngos", "/ngos"],
  [
    "/institution/registrations/PAWS27-I-Q2W9R",
    "/institution/registrations/[ref]",
  ],
  ["/competitions/street-friends", "/competitions/[slug]"],
  ["/institutions/register", "/institutions/register"],
  ["/made-up/Riya-Sharma", null],
])("knows %s as %s", (path, template) => {
  expect(routeTemplateOf(path)).toBe(template);
});

it("names only whole public pages", () => {
  expect(pageLabel("/ngos")).toBe(messages.nav.links.ngos);
  expect(pageLabel("/ngos/[slug]")).toBeNull();
  expect(pageLabel("/admin/settings")).toBeNull();
  expect(pageLabel("/ngos?q=x")).toBeNull();
});
