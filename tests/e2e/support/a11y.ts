import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * The page in front of the test has a <main>, one h1, a nonempty title and
 * no axe violations under every default rule. `label` names it in failures.
 */
export async function expectAccessible(page: Page, label: string) {
  // The router may keep previous route groups in hidden Activity trees.
  // Only one current, accessible main landmark may exist.
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // A client navigation or action can show the new content while Next
  // replaces its streamed metadata. Wait for the title before auditing.
  await expect(page, `the <title> of ${label}`).toHaveTitle(/\S/);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map((node) => ({
        target: node.target.join(" "),
        detail: node.failureSummary,
      })),
    })),
    `axe violations on ${label}`
  ).toEqual([]);
}

/** Opens `path`, which must answer below 400, and checks it as above. */
export async function expectRendersAccessibly(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), `HTTP status of ${path}`).toBeLessThan(400);
  await expectAccessible(page, path);
}

/** The same checks with the dark theme on (`.dark` on <html>). */
export async function expectAccessibleInDark(page: Page, label: string) {
  // Measure the displayed theme, not a frame in the middle of a CSS
  // variable/paint update immediately after changing the root class.
  const setDark = (dark: boolean) =>
    page.evaluate(async (enabled) => {
      document.documentElement.classList.toggle("dark", enabled);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }, dark);
  await setDark(true);
  await expectAccessible(page, `${label} (dark)`);
  await setDark(false);
}
