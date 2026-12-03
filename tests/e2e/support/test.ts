import {
  expect,
  test as base,
  type BrowserContext,
  type WebError,
} from "@playwright/test";

export { expect };
export type * from "@playwright/test";

function assertNoBrowserErrors(errors: string[]) {
  expect(
    errors.splice(0),
    "Unhandled browser errors (see Playwright trace)"
  ).toEqual([]);
}

export const test = base.extend<
  { _checkBrowserErrors: void },
  { _browserErrors: string[] }
>({
  _browserErrors: [
    async ({ browser }, use) => {
      const errors: string[] = [];
      const record = (webError: WebError) => {
        // Error messages and page addresses can include credentials or tokens.
        errors.push(webError.error().constructor.name);
      };
      const observe = (context: BrowserContext) => {
        context.on("weberror", record);
      };

      // Watch all contexts, including those opened by a helper or beforeAll.
      browser.on("context", observe);
      for (const context of browser.contexts()) observe(context);
      try {
        await use(errors);
      } finally {
        browser.off("context", observe);
        for (const context of browser.contexts())
          context.off("weberror", record);
        // Tests normally drain these errors. Catch any left by afterAll too.
        assertNoBrowserErrors(errors);
      }
    },
    { scope: "worker", auto: true },
  ],
  _checkBrowserErrors: [
    async ({ _browserErrors, context }, use) => {
      // Assert before Playwright tears down the context and its trace.
      void context;
      await use();
      assertNoBrowserErrors(_browserErrors);
    },
    { auto: true },
  ],
});
