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
