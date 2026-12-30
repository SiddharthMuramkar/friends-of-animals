// Where on the site a person is, and which pages an answer may point to.
// A path can hold a school's reference or a child's id, so only its route
// template is ever used.

import { messages } from "../../../i18n/messages";
import {
  APP_ROUTE_TEMPLATES,
  APP_ROUTES,
  fitsTemplate,
} from "../../../lib/app-routes";
import { ROUTES } from "../../../lib/routes";
import { HELP_GUIDE } from "../../../content/help/guide";

const TEMPLATES: readonly string[] = [
  ...Object.values(ROUTES).map(({ path }) => path),
  ...Object.values(APP_ROUTES),
  ...APP_ROUTE_TEMPLATES,
];

/** The route template of `path`, or null for a page that isn't ours. */
export function routeTemplateOf(path: string): string | null {
  return (
    TEMPLATES.find((template) => template === path) ??
    TEMPLATES.find((template) => fitsTemplate(path, template)) ??
    null
  );
}

const NAV_LABELS: Readonly<Record<string, string>> = messages.nav.links;

/**
 * The name of a page anyone may be sent to, or null. Only whole addresses
 * from our own lists: never one with a blank, a query or a stray word.
 */
export function pageLabel(href: string): string | null {
  const section = HELP_GUIDE.find(({ route }) => route === href);
  if (section && !href.includes("[")) return section.title;
  const route = Object.values(ROUTES).find(({ path }) => path === href);
  return route && !href.includes("[") && !("nonProduction" in route)
    ? (NAV_LABELS[route.id] ?? null)
    : null;
}
