import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COMPONENTS_DIR = import.meta.dirname;
const readSource = (relativePath: string) =>
  readFileSync(path.resolve(COMPONENTS_DIR, relativePath), "utf8");

const GLOBALS_CSS = readSource("../app/globals.css");
const SITE_HEADER_TSX = readSource("./site-header.tsx");
const PUBLIC_FRAME_TSX = readSource("./layout/public-frame.tsx");
const HEADER_NAV_TSX = readSource("./header-nav.tsx");
const THEME_TOGGLE_TSX = readSource("./theme-toggle.tsx");

const GLASS_TOKENS = [
  "--glass-bg",
  "--glass-bg-drawer",
  "--glass-border",
  "--glass-button-border",
  "--glass-sheen",
  "--glass-shadow",
  "--glass-filter",
  "--glass-drawer-filter",
  "--glass-pill-hover",
] as const;

type CssBlock = { prelude: string; body: string };

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function normalizeCss(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Splits a CSS chunk into top-level `prelude { body }` blocks. */
function parseCssBlocks(css: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let i = 0;
  let start = 0;

  while (i < css.length) {
    const ch = css[i];
    if (ch === ";") {
      i += 1;
      start = i;
      continue;
    }
    if (ch === "{") {
      const prelude = css.slice(start, i).trim();
      let depth = 1;
      const bodyStart = i + 1;
      i += 1;
      while (i < css.length && depth > 0) {
        if (css[i] === "{") depth += 1;
        else if (css[i] === "}") depth -= 1;
        i += 1;
      }
      const body = css.slice(bodyStart, i - 1).trim();
      blocks.push({ prelude, body });
      start = i;
      continue;
    }
    i += 1;
  }

  return blocks;
}

describe("Liquid Glass CSS and component contract", () => {
  const strippedCss = stripCssComments(GLOBALS_CSS);
  const topBlocks = parseCssBlocks(strippedCss);
  const componentRules = topBlocks
    .filter((block) => normalizeCss(block.prelude) === "@layer components")
    .flatMap((block) => parseCssBlocks(block.body));

  it("defines all Liquid Glass tokens in both light :root and .dark themes", () => {
    const lightRoot = topBlocks
      .filter((block) => normalizeCss(block.prelude) === ":root")
      .map((block) => block.body)
      .join("\n");
    const darkTheme = topBlocks
      .filter((block) => normalizeCss(block.prelude) === ".dark")
      .map((block) => block.body)
      .join("\n");

    expect(lightRoot.length).toBeGreaterThan(0);
    expect(darkTheme.length).toBeGreaterThan(0);

    for (const token of GLASS_TOKENS) {
      const declaration = new RegExp(`${token}\\s*:`);
      expect(lightRoot, `light :root defines ${token}`).toMatch(declaration);
      expect(darkTheme, `.dark defines ${token}`).toMatch(declaration);
    }
  });

  it("guards backdrop-filter with @supports and sets both prefixed and standard properties", () => {
    const supportsBlock = componentRules.find((block) => {
      const prelude = normalizeCss(block.prelude);
      return (
        prelude.startsWith("@supports") &&
        /(?:^|[\s(])backdrop-filter\s*:/.test(prelude) &&
        /-webkit-backdrop-filter\s*:/.test(prelude)
      );
    });
    expect(supportsBlock, "@supports backdrop-filter guard").toBeDefined();

    const innerRules = parseCssBlocks(supportsBlock!.body);
    const barRule = innerRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-bar"
    );
    const drawerRule = innerRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-drawer"
    );
    const pillHoverRule = innerRules.find(
      (rule) =>
        normalizeCss(rule.prelude) ===
        ".liquid-glass-pill:hover, .liquid-glass-pill:active"
    );
    const buttonRule = innerRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-button"
    );
    const buttonHoverRule = innerRules.find(
      (rule) =>
        normalizeCss(rule.prelude) ===
        ".liquid-glass-button:hover, .liquid-glass-button:active"
    );

    expect(barRule, ".liquid-glass-bar inside @supports").toBeDefined();
    expect(barRule!.body).toMatch(
      /-webkit-backdrop-filter\s*:\s*var\(--glass-filter\)/
    );
    expect(barRule!.body).toMatch(
      /(?:^|[;\s])backdrop-filter\s*:\s*var\(--glass-filter\)/
    );

    expect(drawerRule, ".liquid-glass-drawer inside @supports").toBeDefined();
    expect(drawerRule!.body).toMatch(
      /-webkit-backdrop-filter\s*:\s*var\(--glass-drawer-filter\)/
    );
    expect(drawerRule!.body).toMatch(
      /(?:^|[;\s])backdrop-filter\s*:\s*var\(--glass-drawer-filter\)/
    );

    expect(pillHoverRule?.body).toMatch(
      /background-color\s*:\s*var\(--glass-pill-hover\)/
    );
    expect(buttonRule?.body).toMatch(
      /background-color\s*:\s*var\(--glass-button-bg\)/
    );
    expect(buttonRule?.body).toMatch(
      /border-color\s*:\s*var\(--glass-button-border\)/
    );
    expect(buttonHoverRule?.body).toMatch(
      /background-color\s*:\s*var\(--glass-button-hover\)/
    );

    const baselineBar = componentRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-bar"
    );
    const baselineDrawer = componentRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-drawer"
    );
    const baselinePillHover = componentRules.find(
      (rule) =>
        normalizeCss(rule.prelude) ===
        ".liquid-glass-pill:hover, .liquid-glass-pill:active"
    );
    const baselineButton = componentRules.find(
      (rule) => normalizeCss(rule.prelude) === ".liquid-glass-button"
    );
    const baselineButtonHover = componentRules.find(
      (rule) =>
        normalizeCss(rule.prelude) ===
        ".liquid-glass-button:hover, .liquid-glass-button:active"
    );
    expect(baselineBar?.body).toMatch(
      /background-color\s*:\s*var\(--background\)/
    );
    expect(baselineDrawer?.body).toMatch(
      /background-color\s*:\s*var\(--background\)/
    );
    expect(baselinePillHover?.body).toMatch(
      /background-color\s*:\s*var\(--surface-muted\)/
    );
    expect(baselineButton?.body).toMatch(
      /background-color\s*:\s*var\(--background\)/
    );
    expect(baselineButton?.body).toMatch(
      /border\s*:\s*1px solid var\(--border-strong\)/
    );
    expect(baselineButtonHover?.body).toMatch(
      /background-color\s*:\s*var\(--surface-muted\)/
    );
  });

  it("scopes upward bleed to [data-public-shell] and disables it on /safeguarding via unlayered rules", () => {
    const bleedRule = componentRules.find((rule) => {
      const selector = normalizeCss(rule.prelude);
      return (
        selector.includes("[data-public-shell]") &&
        selector.includes("section.section-band:first-of-type") &&
        selector.includes("::before") &&
        /bottom\s*:\s*100%/.test(rule.body)
      );
    });

    expect(bleedRule, "[data-public-shell] upward bleed rule").toBeDefined();
    expect(normalizeCss(bleedRule!.prelude)).toContain(
      'div:not([aria-hidden="true"]) ~ article'
    );
    expect(bleedRule!.body).toMatch(/height\s*:\s*var\(--header-height\)/);
    expect(bleedRule!.body).toMatch(
      /background-color\s*:\s*var\(--band-colour\)/
    );
    expect(bleedRule!.body).toMatch(/pointer-events\s*:\s*none/);

    // Unlayered so both rules beat @layer components regardless of specificity;
    // @supports selector(:has(*)) isolates Rule 2 so LightningCSS cannot merge
    // it with Rule 1 (which Firefox 111-120 without :has() would drop).
    const postHydrationRule = topBlocks.find((rule) => {
      const selector = normalizeCss(rule.prelude);
      return (
        selector.includes('html[data-quick-exit="shown"]') &&
        selector.includes("[data-public-shell]") &&
        selector.includes("::before") &&
        !selector.includes(":has(") &&
        /display\s*:\s*none/.test(rule.body)
      );
    });
    const preHydrationRule = topBlocks
      .filter(
        (block) => normalizeCss(block.prelude) === "@supports selector(:has(*))"
      )
      .flatMap((block) => parseCssBlocks(block.body))
      .find((rule) => {
        const selector = normalizeCss(rule.prelude);
        return (
          selector.includes(
            "html:not([data-quick-exit]):has([data-quick-exit-bar])"
          ) &&
          selector.includes("[data-public-shell]") &&
          selector.includes("::before") &&
          !selector.includes('html[data-quick-exit="shown"]') &&
          /display\s*:\s*none/.test(rule.body)
        );
      });

    expect(
      postHydrationRule,
      'unlayered html[data-quick-exit="shown"] rule without :has()'
    ).toBeDefined();
    expect(
      preHydrationRule,
      "unlayered @supports selector(:has(*)) rule for pre-hydration /safeguarding"
    ).toBeDefined();
  });

  it("provides no-blur accessibility and print fallbacks", () => {
    const mediaBody = (query: string) =>
      topBlocks
        .filter((candidate) => normalizeCss(candidate.prelude) === query)
        .map((block) => block.body)
        .join("\n");

    const requiredMedia = [
      "@media (prefers-reduced-transparency: reduce)",
      "@media (prefers-contrast: more)",
      "@media (forced-colors: active)",
      "@media print",
    ] as const;

    for (const query of requiredMedia) {
      const body = mediaBody(query);
      expect(body.length, `${query} fallback block`).toBeGreaterThan(0);
      expect(body, `${query} covers bar`).toContain(".liquid-glass-bar");
      expect(body, `${query} covers drawer`).toContain(".liquid-glass-drawer");
      expect(body, `${query} resets drawer ::backdrop`).toContain(
        ".liquid-glass-drawer::backdrop"
      );
      expect(body, `${query} disables webkit backdrop-filter`).toMatch(
        /-webkit-backdrop-filter\s*:\s*none/
      );
      expect(body, `${query} disables backdrop-filter`).toMatch(
        /(?:^|[;\s])backdrop-filter\s*:\s*none/
      );
      expect(body, `${query} disables top-band bleed`).toContain(
        "[data-public-shell]"
      );
    }

    for (const query of [
      "@media (prefers-reduced-transparency: reduce)",
      "@media (prefers-contrast: more)",
    ] as const) {
      const body = mediaBody(query);
      expect(body, `${query} sets opaque background`).toMatch(
        /background-color\s*:\s*var\(--background\)/
      );
      expect(body, `${query} overrides --glass-border`).toMatch(
        /--glass-border\s*:\s*var\(--border(?:-strong)?\)/
      );
      expect(body, `${query} resets drawer ::backdrop`).toContain(
        ".liquid-glass-drawer::backdrop"
      );
    }
  });

  it("wires Liquid Glass into SiteHeader, PublicFrame, and HeaderNav while keeping theme control defaults unchanged", () => {
    const headerTag = SITE_HEADER_TSX.match(/<header\b[^>]*>/)?.[0];
    expect(headerTag, "<header> opening tag").toBeDefined();
    expect(headerTag).toMatch(/\bdata-site-header\b/);
    expect(headerTag).toMatch(/\bliquid-glass-bar\b/);

    const themeToggleTag = SITE_HEADER_TSX.match(/<ThemeToggle\b[^>]*\/>/)?.[0];
    expect(themeToggleTag, "<ThemeToggle /> tag").toBeDefined();
    expect(themeToggleTag).toMatch(/\bsurface=["']glass["']/);

    expect(PUBLIC_FRAME_TSX).toMatch(/\bdata-public-shell\b/);

    expect(HEADER_NAV_TSX).toContain("liquid-glass-pill");
    expect(HEADER_NAV_TSX).toContain("liquid-glass-button");
    expect(HEADER_NAV_TSX).toContain("liquid-glass-drawer");
    expect(HEADER_NAV_TSX).not.toContain("backdrop:backdrop-blur-");

    const themeSwitchTag = HEADER_NAV_TSX.match(/<ThemeSwitch\b[^>]*\/>/)?.[0];
    expect(themeSwitchTag, "<ThemeSwitch /> tag").toBeDefined();
    expect(themeSwitchTag).toMatch(/\bsurface=["']glass["']/);

    const [themeToggleSource, themeSwitchSource] = THEME_TOGGLE_TSX.split(
      /export function ThemeSwitch\b/
    );
    expect(themeToggleSource).toMatch(/surface\s*(?:=|\?\?)\s*["']default["']/);
    expect(themeToggleSource).toMatch(/surface\s*===\s*["']glass["']/);
    expect(themeToggleSource).toContain("liquid-glass-pill");

    expect(themeSwitchSource, "ThemeSwitch implementation").toBeDefined();
    expect(themeSwitchSource).toMatch(/surface\s*(?:=|\?\?)\s*["']default["']/);
    expect(themeSwitchSource).toMatch(/surface\s*===\s*["']glass["']/);
    expect(themeSwitchSource).toContain("liquid-glass-pill");
  });
});
