/** Serialized, translated navigation data. This file can run in the browser;
 * neither the role grants nor policy live in the client. */
export type WorkspaceLink = {
  href: string;
  label: string;
  exact?: boolean;
  activePaths?: string[];
};
export type WorkspaceGroup = { title: string; items: WorkspaceLink[] };

/** The most specific matching destination, not Home plus every matching parent. */
export function activeLink(
  groups: WorkspaceGroup[],
  pathname: string | null
): string | undefined {
  if (!pathname) return undefined;
  let best: { href: string; length: number } | undefined;
  for (const { items } of groups) {
    for (const link of items) {
      for (const path of [link.href, ...(link.activePaths ?? [])]) {
        const clean = path.split(/[?#]/)[0]!;
        const matches =
          pathname === clean ||
          ((path !== link.href || !link.exact) &&
            pathname.startsWith(`${clean}/`));
        if (matches && (!best || clean.length > best.length))
          best = { href: link.href, length: clean.length };
      }
    }
  }
  return best?.href;
}
