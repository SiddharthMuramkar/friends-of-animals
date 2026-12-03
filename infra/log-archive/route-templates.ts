// Build-time route inventory of the App Router. A request URL can contain
// arbitrary identifying text (including URLs that return 404), so the
// archive only emits a template that actually exists in the application.

import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function appRouteTemplates(): string[] {
  const routes = new Set<string>([
    "/robots.txt",
    "/sitemap.xml",
    "/favicon.ico",
  ]);
  function visit(dir: string, segments: string[]) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isFile() && /^(page|route)\.[jt]sx?$/.test(item.name)) {
        routes.add(`/${segments.join("/")}`);
      } else if (
        item.isDirectory() &&
        !item.name.startsWith("_") &&
        !item.name.startsWith("@")
      ) {
        // Route groups are not URL path segments.
        const next = item.name.startsWith("(")
          ? segments
          : [...segments, item.name];
        visit(path.join(dir, item.name), next);
      }
    }
  }
  visit(fileURLToPath(new URL("../../src/app/", import.meta.url)), []);
  return [...routes].sort();
}

declare const LOG_ARCHIVE_ROUTE_TEMPLATES: string[];

// esbuild embeds the inventory in the Lambda; source execution (tests)
// reads the same inventory from the checkout.
const routes =
  typeof LOG_ARCHIVE_ROUTE_TEMPLATES === "undefined"
    ? appRouteTemplates()
    : LOG_ARCHIVE_ROUTE_TEMPLATES;

const dynamic = (segment: string) => segment.startsWith("[");
const catchAll = (segment: string) => /^\[\[?\.\.\./.test(segment);
const candidates = routes
  .map((route) => ({ route, parts: route.slice(1).split("/").filter(Boolean) }))
  .sort((a, b) => {
    // Static routes win over dynamic ones at the first different segment.
    const rank = (value: string | undefined) =>
      value === undefined ? 0 : catchAll(value) ? 3 : dynamic(value) ? 2 : 1;
    for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
      const difference = rank(a.parts[i]) - rank(b.parts[i]);
      if (difference !== 0) return difference;
    }
    return 0;
  });

/** A known route template without a query, identifier, or request hostname. */
export function archiveRouteTemplate(raw: string): string {
  const pathname = raw.split(/[?#]/, 1)[0] ?? "";
  if (!pathname.startsWith("/")) return "[unknown route]";
  let segments: string[];
  try {
    segments = pathname
      .slice(1)
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
  } catch {
    return "[unknown route]";
  }
  if (segments[0] === "_next" && segments[1] === "static") {
    return "/_next/static/[asset]";
  }
  for (const { route, parts } of candidates) {
    let index = 0;
    while (index < parts.length) {
      const part = parts[index]!;
      if (catchAll(part)) {
        if (index < segments.length || part.startsWith("[[")) return route;
        break;
      }
      if (
        index >= segments.length ||
        (!dynamic(part) && part !== segments[index])
      )
        break;
      index++;
    }
    if (index === segments.length && index === parts.length) return route;
  }
  return "[unknown route]";
}
