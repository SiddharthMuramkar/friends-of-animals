// What `pnpm check:server-log` reads in the log of a server the Playwright
// journeys ran against (.github/workflows/ci.yml). A journey can pass while
// the server logs an error behind it: a background re-render of a cached
// page that failed, or a request that threw after its response was sent.
// Each such error fails the job. Loads under plain Node: no imports.

/**
 * The first line of an error Next.js logs: `⨯ …` for a request, a
 * render or an unhandled rejection, and `Error: …` (or `TypeError: …`) for
 * one logged with console.error or console.warn, such as a prerender's
 * unexpected cache miss.
 */
const ERROR_START = /^(?:⨯ |(?:[A-Z]\w*)?Error(?: \[\w+\])?: )/;

/**
 * Errors that are the app answering as designed, not faults: a use case's
 * refusal (a DomainError, e.g. a staff page asked for by a session that
 * hasn't passed its second factor) that the page turns into its own answer.
 */
const EXPECTED = [/^⨯ Error \[DomainError\]: /];

/**
 * The errors in `log`, each first line once, with how often it appeared
 * when more than once. Empty when the server logged none.
 */
export function serverLogProblems(log: string): string[] {
  const counts = new Map<string, number>();
  for (const raw of log.split("\n")) {
    const line = raw.trimEnd();
    if (!ERROR_START.test(line)) continue;
    if (EXPECTED.some((expected) => expected.test(line))) continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, n]) =>
    n === 1 ? line : `${line} (${n} times)`
  );
}

/**
 * Next.js bugs whose log lines the app can't avoid, each with the version
 * that fixes it. Once the installed Next.js has the fix, the line is a
 * fault again, so an upgrade removes the allowance without anyone
 * remembering to.
 */
const UPSTREAM_BUGS = [
  {
    // With Partial Prefetching, a Draft Mode request (the CMS's "Preview on
    // the site") renders an embedded runtime prefetch whose final
    // prerender expects cache entries Draft Mode never saves, so it logs a
    // miss for every cached read on the page and the routes it prefetches.
    // Pages still answer correctly.
    line: /^Error: Route "[^"]+": Unexpected cache miss after cache warming phase during prerendering\./,
    issue: "vercel/next.js#100680",
    fixedIn: [16, 5, 0],
  },
] as const;

function atLeast(version: string, fixedIn: readonly number[]): boolean {
  const parts = version.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) {
    const have = parts[i] ?? 0;
    if (have !== fixedIn[i]) return have > fixedIn[i]!;
  }
  return true;
}

/**
 * Splits `problems` (from serverLogProblems) into faults and lines of a
 * known Next.js bug that `nextVersion` still has.
 */
export function upstreamNextBugs(
  problems: readonly string[],
  nextVersion: string
): { faults: string[]; upstream: string[] } {
  const faults: string[] = [];
  const upstream: string[] = [];
  for (const problem of problems) {
    const bug = UPSTREAM_BUGS.find(
      ({ line, fixedIn }) =>
        line.test(problem) && !atLeast(nextVersion, fixedIn)
    );
    if (bug) {
      upstream.push(
        `${problem} (${bug.issue}, fixed in Next.js ${bug.fixedIn.join(".")})`
      );
    } else {
      faults.push(problem);
    }
  }
  return { faults, upstream };
}
