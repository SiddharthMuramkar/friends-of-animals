import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import {
  GUIDE_TARGET_IDS,
  GUIDE_TARGETS,
  isGuideTargetId,
} from "./guide-targets";

const src = path.join(process.cwd(), "src");
const wordsFor = (set: "targets" | "show" | "directions", id: string) =>
  id
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages.helper[set]
    );

/** Every id a file's `data-guide` or `guide` attributes can hold. */
function idsIn(source: string): string[] {
  return [...source.matchAll(/\b(?:data-guide|guide)=("[^"]*"|\{[^}]*\})/g)]
    .flatMap(([, value = ""]) => [...value.matchAll(/"([^"]*)"/g)])
    .map(([, id = ""]) => id);
}

const files = new Map(
  readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .map((file) => [
      path.join(src, file),
      readFileSync(path.join(src, file), "utf8"),
    ])
);
const uses = [...files].flatMap(([file, source]) =>
  idsIn(source).map((id) => ({ id, file }))
);

function resolve(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith("@/")
    ? path.join(src, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.join(path.dirname(from), specifier)
      : null;
  if (base === null) return undefined;
  return [`${base}.tsx`, `${base}.ts`, path.join(base, "index.ts")].find(
    (file) => existsSync(file)
  );
}

/** `entry` and every file it loads, directly or not. */
function loadedBy(entries: string[]): Set<string> {
  const seen = new Set(entries);
  for (const file of seen) {
    const source = files.get(file) ?? readFileSync(file, "utf8");
    for (const [, specifier = ""] of source.matchAll(
      /\bfrom "([^"]+)"|\bimport\("([^"]+)"\)/g
    )) {
      const next = resolve(file, specifier);
      if (next) seen.add(next);
    }
  }
  return seen;
}

const pages = [...files.keys()].filter((file) => file.endsWith("/page.tsx"));

/** The page a route template names and the layouts around it. */
function entriesOf(route: string): string[] {
  const page = pages.find((file) => {
    const segments = path
      .relative(path.join(src, "app"), path.dirname(file))
      .split(path.sep)
      .filter((segment) => !/^\(.*\)$/.test(segment));
    return `/${segments.join("/")}` === route;
  });
  if (!page) return [];
  const entries = [page];
  for (
    let dir = path.dirname(page);
    dir.startsWith(path.join(src, "app"));
    dir = path.dirname(dir)
  ) {
    const layout = path.join(dir, "layout.tsx");
    if (files.has(layout)) entries.push(layout);
  }
  return entries;
}

describe("the controls the helper can point at", () => {
  it.each(GUIDE_TARGET_IDS)("has all its words for %s", (id) => {
    for (const set of ["targets", "show", "directions"] as const)
      expect(wordsFor(set, id), set).toEqual(expect.stringMatching(/\S/));
  });

  it.each(GUIDE_TARGET_IDS)("never points at a final step: %s", (id) => {
    expect(id).not.toMatch(/pay|consent|delete|withdraw|submit|confirm/);
  });

  it("are the only ids controls carry", () => {
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter(({ id }) => !isGuideTargetId(id))).toEqual([]);
  });

  it.each(GUIDE_TARGET_IDS)("%s is on one control of its page", (id) => {
    const { route } = GUIDE_TARGETS[id];
    const entries = entriesOf(route);
    expect(entries, `no page for ${route}`).not.toEqual([]);
    const carriers = uses.filter((use) => use.id === id);
    expect(carriers).toHaveLength(1);
    expect([...loadedBy(entries)]).toContain(carriers[0]!.file);
  });

  it("tells which page loads a control", () => {
    // The check above must be able to fail.
    const carrier = uses.find(({ id }) => id === "ngo.search")!;
    expect([...loadedBy(entriesOf("/schools"))]).not.toContain(carrier.file);
  });
});

describe("the written directions", () => {
  const shown = (set: unknown): string[] =>
    typeof set === "string"
      ? [set]
      : Object.values(set as object).flatMap(shown);
  const everyLabel = Object.entries(messages)
    .filter(([namespace]) => namespace !== "helper")
    .flatMap(([, tree]) => shown(tree));

  it.each(GUIDE_TARGET_IDS)("%s: names only labels the site has", (id) => {
    const quoted = [
      ...String(wordsFor("directions", id)).matchAll(/“([^”]+)”/g),
    ].map(([, label = ""]) => label);
    expect(quoted).not.toEqual([]);
    for (const label of quoted)
      expect(
        everyLabel.some(
          (text) => text === label || text.startsWith(`${label} `)
        ),
        label
      ).toBe(true);
  });
});
