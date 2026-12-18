import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { GUARDIAN_CONSENT_LINK_TEMPLATE } from "@/server/modules/consent-links/delivery";

import { lookupName, nameOr, type NameTree } from "./labels";

type SqlToken =
  | { kind: "string"; value: string }
  | { kind: "ident"; value: string }
  | { kind: "word"; value: string }
  | { kind: "punct"; value: string };

/** Minimal PostgreSQL tokenizer that skips comments and respects quoted literals. */
function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? sql.length : nl + 1;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    if ((ch === "E" || ch === "e") && sql[i + 1] === "'") {
      i += 2;
      let val = "";
      while (i < sql.length) {
        if (sql[i] === "\\" && i + 1 < sql.length) {
          const next = sql[i + 1]!;
          val += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            val += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        val += sql[i++]!;
      }
      tokens.push({ kind: "string", value: val });
      continue;
    }
    if (ch === "'") {
      i++;
      let val = "";
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            val += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        val += sql[i++]!;
      }
      tokens.push({ kind: "string", value: val });
      continue;
    }
    if (ch === '"') {
      i++;
      let val = "";
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            val += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        val += sql[i++]!;
      }
      tokens.push({ kind: "ident", value: val });
      continue;
    }
    if ("(),;".includes(ch)) {
      tokens.push({ kind: "punct", value: ch });
      i++;
      continue;
    }
    const start = i;
    while (i < sql.length && !/[\s(),;'"]/.test(sql[i]!)) i++;
    tokens.push({ kind: "word", value: sql.slice(start, i) });
  }
  return tokens;
}

/** Extract column values from `INSERT INTO <table> (...) VALUES (...), ...`. */
function extractSqlColumnValues(
  sql: string,
  tableName: string,
  columnName: string
): string[] {
  const tokens = tokenizeSql(sql);
  const found: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t0 = tokens[i];
    const t1 = tokens[i + 1];
    const t2 = tokens[i + 2];
    if (
      t0?.kind !== "word" ||
      t0.value.toUpperCase() !== "INSERT" ||
      t1?.kind !== "word" ||
      t1.value.toUpperCase() !== "INTO" ||
      (t2?.kind !== "ident" && t2?.kind !== "word") ||
      t2.value.toLowerCase() !== tableName
    ) {
      continue;
    }

    let j = i + 3;
    const cols: string[] = [];
    if (tokens[j]?.kind === "punct" && tokens[j]?.value === "(") {
      j++;
      while (
        j < tokens.length &&
        !(tokens[j]?.kind === "punct" && tokens[j]?.value === ")")
      ) {
        const col = tokens[j];
        if (col?.kind === "ident" || col?.kind === "word") {
          cols.push(col.value.toLowerCase());
        }
        j++;
      }
      j++;
    }

    const colIdx = cols.indexOf(columnName.toLowerCase());
    if (
      colIdx === -1 ||
      tokens[j]?.kind !== "word" ||
      tokens[j]?.value.toUpperCase() !== "VALUES"
    ) {
      continue;
    }
    j++;

    while (j < tokens.length) {
      if (tokens[j]?.kind !== "punct" || tokens[j]?.value !== "(") break;
      j++;
      const tuple: SqlToken[][] = [];
      let cur: SqlToken[] = [];
      let depth = 0;
      while (j < tokens.length) {
        const tok = tokens[j]!;
        if (tok.kind === "punct" && tok.value === "(") {
          depth++;
          cur.push(tok);
          j++;
          continue;
        }
        if (tok.kind === "punct" && tok.value === ")") {
          if (depth === 0) {
            tuple.push(cur);
            j++;
            break;
          }
          depth--;
          cur.push(tok);
          j++;
          continue;
        }
        if (tok.kind === "punct" && tok.value === "," && depth === 0) {
          tuple.push(cur);
          cur = [];
          j++;
          continue;
        }
        cur.push(tok);
        j++;
      }

      const cell = tuple[colIdx];
      if (cell?.length === 1 && cell[0]?.kind === "string") {
        found.push(cell[0].value);
      }

      if (tokens[j]?.kind === "punct" && tokens[j]?.value === ",") {
        j++;
        continue;
      }
      break;
    }
    i = j - 1;
  }

  return found;
}

/** Extract template keys seeded in `src/server/seed/consent-link-templates.ts`. */
function extractConsentLinkSeedKeys(rootDir: string): string[] {
  const seedFile = path.join(
    rootDir,
    "src",
    "server",
    "seed",
    "consent-link-templates.ts"
  );
  const source = readFileSync(seedFile, "utf8");

  // Map imported identifier names to their relative module paths.
  const importSources = new Map<string, string>();
  for (const match of source.matchAll(
    /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g
  )) {
    const specifiers = match[1]!;
    const fromPath = match[2]!;
    for (const part of specifiers.split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const alias = cleaned.split(/\s+as\s+/);
      const localName = (alias[1] ?? alias[0])!.trim();
      const importedName = alias[0]!.trim();
      importSources.set(localName, `${fromPath}#${importedName}`);
    }
  }

  const keys: string[] = [];
  for (const match of source.matchAll(
    /\bkey\s*:\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z_][A-Za-z0-9_]*))/g
  )) {
    const literal = match[1] ?? match[2];
    if (literal) {
      keys.push(literal);
      continue;
    }
    const ident = match[3]!;
    const resolved = importSources.get(ident);
    if (!resolved) {
      throw new Error(`Could not resolve template key identifier: ${ident}`);
    }
    const [relPath, exportedName] = resolved.split("#");
    const targetFile = path.resolve(path.dirname(seedFile), `${relPath}.ts`);
    const targetSource = readFileSync(targetFile, "utf8");
    const def = targetSource.match(
      new RegExp(`export\\s+const\\s+${exportedName}\\s*=\\s*["']([^"']+)["']`)
    );
    if (!def?.[1]) {
      throw new Error(
        `Could not resolve constant ${exportedName} in ${targetFile}`
      );
    }
    keys.push(def[1]);
  }
  return keys;
}

function collectSeededTemplatesAndEvents() {
  const rootDir = process.cwd();
  const drizzleDir = path.join(rootDir, "drizzle");
  const sqlFiles = readdirSync(drizzleDir)
    .filter((file) => file.endsWith(".sql"))
    .toSorted();

  const templateKeys = new Set<string>();
  const eventTypes = new Set<string>();

  for (const file of sqlFiles) {
    const sql = readFileSync(path.join(drizzleDir, file), "utf8");
    for (const key of extractSqlColumnValues(sql, "message_template", "key")) {
      templateKeys.add(key);
    }
    for (const eventType of extractSqlColumnValues(
      sql,
      "message_route",
      "event_type"
    )) {
      eventTypes.add(eventType);
    }
  }

  for (const key of extractConsentLinkSeedKeys(rootDir)) {
    templateKeys.add(key);
  }

  return {
    templateKeys: [...templateKeys].toSorted(),
    eventTypes: [...eventTypes].toSorted(),
  };
}

describe("lookupName and nameOr", () => {
  const sample: NameTree = {
    guardian_consent_link: "Guardian consent link",
    identity: { welcome: "Welcome" },
    adoption: {
      application_adopted: {
        _self: "Adoption confirmed (applicant)",
        organisation: "Adoption confirmed (organisation)",
      },
      application_withdrawn: {
        _self: "Adoption application withdrawn (applicant)",
        coordinators: "Adoption application withdrawn (coordinators)",
        organisation: "Adoption application withdrawn (organisation)",
      },
    },
    broken: {
      _self: { nested: "not a string" },
    },
  };

  it("looks up plain dotted and single-segment keys", () => {
    expect(lookupName(sample, "identity.welcome")).toBe("Welcome");
    expect(lookupName(sample, "guardian_consent_link")).toBe(
      "Guardian consent link"
    );
  });

  it("resolves _self when a dotted key is also a prefix of nested keys", () => {
    expect(lookupName(sample, "adoption.application_adopted")).toBe(
      "Adoption confirmed (applicant)"
    );
    expect(
      lookupName(sample, "adoption.application_adopted.organisation")
    ).toBe("Adoption confirmed (organisation)");
    expect(lookupName(sample, "adoption.application_withdrawn")).toBe(
      "Adoption application withdrawn (applicant)"
    );
    expect(
      lookupName(sample, "adoption.application_withdrawn.coordinators")
    ).toBe("Adoption application withdrawn (coordinators)");
    expect(
      lookupName(sample, "adoption.application_withdrawn.organisation")
    ).toBe("Adoption application withdrawn (organisation)");
  });

  it("returns undefined for missing paths, intermediate nodes without _self, non-string _self, and prototype properties", () => {
    expect(lookupName(sample, "adoption")).toBeUndefined();
    expect(lookupName(sample, "identity.missing")).toBeUndefined();
    expect(lookupName(sample, "identity.welcome.extra")).toBeUndefined();
    expect(lookupName(sample, "broken")).toBeUndefined();
    expect(lookupName(sample, "toString")).toBeUndefined();
    expect(lookupName(sample, "identity.constructor")).toBeUndefined();
    expect(lookupName(sample, "")).toBeUndefined();
  });

  it("falls back to the raw dotted key in nameOr when no label exists", () => {
    expect(nameOr(sample, "adoption.application_adopted")).toBe(
      "Adoption confirmed (applicant)"
    );
    expect(nameOr(sample, "adoption")).toBe("adoption");
    expect(nameOr(sample, "unknown.template_key")).toBe("unknown.template_key");
  });
});

describe("adminTemplates catalogue coverage", () => {
  const { templateKeys, eventTypes } = collectSeededTemplatesAndEvents();

  it("parses all seeded template keys and event types", () => {
    expect(templateKeys.length).toBeGreaterThanOrEqual(125);
    expect(eventTypes.length).toBeGreaterThanOrEqual(89);
    expect(templateKeys).toContain(GUARDIAN_CONSENT_LINK_TEMPLATE);
  });

  it("gives every seeded message template a plain human-readable name", () => {
    const keysTree: NameTree = messages.adminTemplates.keys;
    const missing: string[] = [];
    const malformed: string[] = [];

    for (const key of templateKeys) {
      const label = lookupName(keysTree, key);
      if (label === undefined || label.trim() === "") {
        missing.push(key);
        continue;
      }
      if (label === key || /[._]/.test(label)) {
        malformed.push(`${key} => ${label}`);
      }
    }

    expect(missing, "templates missing from adminTemplates.keys").toEqual([]);
    expect(
      malformed,
      "template labels containing raw snake_case or dots"
    ).toEqual([]);
  });

  it("gives every seeded event type a plain human-readable name", () => {
    const eventsTree: NameTree = messages.adminTemplates.events;
    const missing: string[] = [];
    const malformed: string[] = [];

    for (const eventType of eventTypes) {
      const label = lookupName(eventsTree, eventType);
      if (label === undefined || label.trim() === "") {
        missing.push(eventType);
        continue;
      }
      if (label === eventType || /[._]/.test(label)) {
        malformed.push(`${eventType} => ${label}`);
      }
    }

    expect(missing, "event types missing from adminTemplates.events").toEqual(
      []
    );
    expect(malformed, "event labels containing raw snake_case or dots").toEqual(
      []
    );
  });
});
