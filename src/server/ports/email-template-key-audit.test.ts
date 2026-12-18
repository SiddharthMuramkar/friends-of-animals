import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CONTEST_EMAIL_TEMPLATES,
  DIRECT_CONTEST_EMAIL_TEMPLATES,
  PRODUCTION_EMAIL_TEMPLATES,
} from "./email-sender-for";

const SERVER_ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * Email port implementation files themselves (which wrap or implement
 * `EmailSender.send`) rather than application callers.
 */
const EXCLUDED_FILES = new Set([
  "ports/email.ts",
  "ports/email-capture.ts",
  "ports/email-resend.ts",
  "ports/email-sender-for.ts",
]);

/**
 * Known non-email `.send(...)` calls in `src/server/` (AWS S3/R2 SDK client,
 * Vercel queue wake transport, and MSG91 SMS adapter). Any other `.send(...)`
 * call in `src/server/` is treated as an email sender and must pass a
 * non-empty `templateKey`.
 */
const NON_EMAIL_SEND_RECEIVERS: Readonly<Record<string, ReadonlySet<string>>> =
  {
    "ports/copy-bucket-s3.ts": new Set(["client"]),
    "ports/storage-r2.ts": new Set(["client"]),
    "outbox/vercel-wake.ts": new Set(["transport"]),
    "modules/notifications/dispatch.ts": new Set(["deps.sms"]),
    "modules/notifications/contact-delivery.ts": new Set(["deps.sms"]),
  };

function collectServerSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectServerSourceFiles(full));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    if (
      entry.name.endsWith(".test.ts") ||
      entry.name.endsWith(".contract.ts")
    ) {
      continue;
    }
    const rel = relative(SERVER_ROOT, full).replaceAll("\\", "/");
    if (EXCLUDED_FILES.has(rel)) continue;
    results.push(full);
  }
  return results.sort();
}

type SendCall = {
  file: string;
  line: number;
  receiver: string;
  args: string[];
};

/**
 * Replaces comments with spaces (preserving newlines) so `.send(` matches
 * ignore commented code while keeping accurate line numbers.
 */
function stripComments(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];
    // Line comment
    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < n && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const c = source[i]!;
        out += c;
        i += 1;
        if (c === "\\" && i < n) {
          out += source[i]!;
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    // Template literal (preserve code inside ${...} with comment stripping)
    if (ch === "`") {
      out += ch;
      i += 1;
      let exprDepth = 0;
      while (i < n) {
        const c = source[i]!;
        if (exprDepth === 0) {
          out += c;
          i += 1;
          if (c === "\\" && i < n) {
            out += source[i]!;
            i += 1;
            continue;
          }
          if (c === "`") break;
          if (c === "$" && source[i] === "{") {
            out += "{";
            i += 1;
            exprDepth = 1;
          }
          continue;
        }
        // Inside ${...}
        if (c === "/" && source[i + 1] === "/") {
          out += "  ";
          i += 2;
          while (i < n && source[i] !== "\n") {
            out += " ";
            i += 1;
          }
          continue;
        }
        if (c === "/" && source[i + 1] === "*") {
          out += "  ";
          i += 2;
          while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
            out += source[i] === "\n" ? "\n" : " ";
            i += 1;
          }
          if (i < n) {
            out += "  ";
            i += 2;
          }
          continue;
        }
        if (c === "'" || c === '"') {
          const quote = c;
          out += c;
          i += 1;
          while (i < n) {
            const sc = source[i]!;
            out += sc;
            i += 1;
            if (sc === "\\" && i < n) {
              out += source[i]!;
              i += 1;
              continue;
            }
            if (sc === quote) break;
          }
          continue;
        }
        if (c === "{") exprDepth += 1;
        else if (c === "}") exprDepth -= 1;
        out += c;
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Extracts top-level comma-separated argument slices from `code` starting at
 * `openParenIndex` (pointing at `(`).
 */
function parseCallArguments(code: string, openParenIndex: number): string[] {
  const args: string[] = [];
  let i = openParenIndex + 1;
  const n = code.length;
  let argStart = i;
  let parenDepth = 1;
  let braceDepth = 0;
  let bracketDepth = 0;

  while (i < n && parenDepth > 0) {
    const ch = code[i]!;
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        const c = code[i]!;
        i += 1;
        if (c === "\\" && i < n) {
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    if (ch === "`") {
      i += 1;
      let exprDepth = 0;
      while (i < n) {
        const c = code[i]!;
        i += 1;
        if (exprDepth === 0) {
          if (c === "\\" && i < n) {
            i += 1;
            continue;
          }
          if (c === "`") break;
          if (c === "$" && code[i] === "{") {
            i += 1;
            exprDepth = 1;
          }
          continue;
        }
        if (c === "{") exprDepth += 1;
        else if (c === "}") exprDepth -= 1;
      }
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        const slice = code.slice(argStart, i).trim();
        if (slice.length > 0) args.push(slice);
        break;
      }
    } else if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    else if (
      ch === "," &&
      parenDepth === 1 &&
      braceDepth === 0 &&
      bracketDepth === 0
    ) {
      args.push(code.slice(argStart, i).trim());
      argStart = i + 1;
    }
    i += 1;
  }

  return args;
}

/**
 * Extracts the receiver token immediately before `.send(` (handling chained
 * property access like `deps.email` and parenthesised assertions like
 * `(deps.email as EmailSender)`).
 */
function receiverBeforeDot(code: string, dotIndex: number): string {
  let end = dotIndex;
  while (end > 0 && /\s/.test(code[end - 1]!)) end -= 1;
  if (end === 0) return "";
  if (code[end - 1] === ")") {
    let depth = 0;
    let start = end - 1;
    while (start >= 0) {
      if (code[start] === ")") depth += 1;
      else if (code[start] === "(") {
        depth -= 1;
        if (depth === 0) break;
      }
      start -= 1;
    }
    return code.slice(Math.max(0, start), end).trim();
  }
  let start = end;
  while (start > 0 && /[A-Za-z0-9_$.]/.test(code[start - 1]!)) {
    start -= 1;
  }
  return code.slice(start, end).trim();
}

function findEmailSendCalls(filePath: string): SendCall[] {
  const rel = relative(SERVER_ROOT, filePath).replaceAll("\\", "/");
  const raw = readFileSync(filePath, "utf8");
  const code = stripComments(raw);
  const nonEmailReceivers = NON_EMAIL_SEND_RECEIVERS[rel];
  const calls: SendCall[] = [];
  const pattern = /\.send\s*\(/g;

  for (const match of code.matchAll(pattern)) {
    const dotIndex = match.index;
    const openParenIndex = dotIndex + match[0].length - 1;
    const receiver = receiverBeforeDot(code, dotIndex);
    if (nonEmailReceivers?.has(receiver)) continue;

    const line = code.slice(0, dotIndex).split("\n").length;
    const args = parseCallArguments(code, openParenIndex);
    calls.push({ file: rel, line, receiver, args });
  }

  return calls;
}

describe("email templateKey static audit", () => {
  it("verifies every email .send(...) call in src/server/ passes a non-empty templateKey", () => {
    const files = collectServerSourceFiles(SERVER_ROOT);
    const allEmailCalls = files.flatMap(findEmailSendCalls);

    // Guard against silent regex/scanner drift: there are 23 email .send()
    // call sites across src/server/ (outbox dispatchers + direct callers).
    expect(allEmailCalls.length).toBeGreaterThanOrEqual(23);

    const violations: string[] = [];
    for (const call of allEmailCalls) {
      const loc = `src/server/${call.file}:${call.line} (${call.receiver}.send)`;
      if (call.args.length < 2) {
        violations.push(`${loc}: missing options second argument`);
        continue;
      }
      const optionsArg = call.args[1]!;
      if (!/\btemplateKey\b/.test(optionsArg)) {
        violations.push(`${loc}: options argument omits templateKey`);
        continue;
      }
      const literalMatch = /\btemplateKey\s*:\s*(['"`])([^'"`]*)\1/.exec(
        optionsArg
      );
      if (literalMatch && literalMatch[2]!.trim() === "") {
        violations.push(`${loc}: templateKey literal is empty`);
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps CONTEST_EMAIL_TEMPLATES a superset of donation and direct contest templates and excludes deferred templates", () => {
    for (const key of PRODUCTION_EMAIL_TEMPLATES) {
      expect(CONTEST_EMAIL_TEMPLATES.has(key)).toBe(true);
    }
    for (const key of DIRECT_CONTEST_EMAIL_TEMPLATES) {
      expect(CONTEST_EMAIL_TEMPLATES.has(key)).toBe(true);
    }
    expect(CONTEST_EMAIL_TEMPLATES.has("guardian_consent_link")).toBe(true);
    expect(CONTEST_EMAIL_TEMPLATES.has("privacy_request.erased")).toBe(true);

    for (const key of CONTEST_EMAIL_TEMPLATES) {
      expect(key.trim()).toBe(key);
      expect(key.length).toBeGreaterThan(0);
    }

    // Contact, breach, and post-pilot templates stay gated until scope="all".
    for (const deferred of [
      "contact.acknowledgement",
      "contact.new_message",
      "breach.authority_notice",
      "breach.principal_notice",
      "competition_invitations.invitation",
      "surveys.invitation",
      "volunteer.application_received",
    ]) {
      expect(CONTEST_EMAIL_TEMPLATES.has(deferred)).toBe(false);
    }
  });
});
