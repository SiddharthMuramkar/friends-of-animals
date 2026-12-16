import { expect, test } from "./support/test";

const PUBLIC_FORM_ROUTES: readonly { path: string; control: string }[] = [
  { path: "/adopt", control: "#filter-pin" },
  { path: "/contact", control: "#contact-email" },
  { path: "/donate", control: "#donate-email" },
  { path: "/sign-in", control: "#email" },
  { path: "/receipts/request", control: "#receipt-email" },
  { path: "/guardian-withdrawal", control: "#guardian-withdrawal-email" },
];

test("form controls stay at least 16px and fit 390px and 360px viewports", async ({
  page,
}) => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    for (const { path, control } of PUBLIC_FORM_ROUTES) {
      const response = await page.goto(path);
      expect(response?.ok(), `${viewport.width}px ${path}`).toBe(true);
      await expect(page.locator(control)).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const { clientWidth, scrollWidth, smallControls } = await page.evaluate(
        () => {
          const undersized: string[] = [];
          for (const el of document.querySelectorAll(
            'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea'
          )) {
            const style = getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden")
              continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
            const fontSize = Number.parseFloat(style.fontSize);
            if (fontSize < 16) {
              undersized.push(
                `${el.tagName}[name=${el.getAttribute("name") ?? ""}] (${fontSize}px)`
              );
            }
          }
          return {
            clientWidth: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            smallControls: undersized,
          };
        }
      );
      expect(scrollWidth, `${viewport.width}px ${path}`).toBe(clientWidth);
      expect(smallControls, `${viewport.width}px ${path}`).toEqual([]);
    }
  }
});

test("public forms expose expected mobile keyboard and autocomplete hints", async ({
  page,
}) => {
  await page.goto("/adopt");
  await expect(page.locator("#filter-state")).toHaveAttribute(
    "autocomplete",
    "address-level1"
  );
  await expect(page.locator("#filter-city")).toHaveAttribute("type", "text");
  await expect(page.locator("#filter-city")).toHaveAttribute(
    "autocomplete",
    "address-level2"
  );
  await expect(page.locator("#filter-pin")).toHaveAttribute("type", "text");
  await expect(page.locator("#filter-pin")).toHaveAttribute(
    "inputmode",
    "numeric"
  );
  await expect(page.locator("#filter-pin")).toHaveAttribute(
    "autocomplete",
    "postal-code"
  );

  await page.goto("/donate");
  await expect(page.locator("#donate-email")).toHaveAttribute("type", "email");
  await expect(page.locator("#donate-email")).toHaveAttribute(
    "inputmode",
    "email"
  );
  await expect(page.locator("#donate-email")).toHaveAttribute(
    "autocomplete",
    "email"
  );
  await expect(page.locator("#donate-other-amount")).toHaveAttribute(
    "type",
    "text"
  );
  await expect(page.locator("#donate-other-amount")).toHaveAttribute(
    "inputmode",
    "decimal"
  );

  await page.goto("/sign-in");
  await expect(page.locator("#email")).toHaveAttribute("type", "email");
  await expect(page.locator("#email")).toHaveAttribute("inputmode", "email");
  await expect(page.locator("#email")).toHaveAttribute(
    "autocomplete",
    "username"
  );

  await page.goto("/receipts/request");
  await expect(page.locator("#receipt-email")).toHaveAttribute("type", "email");
  await expect(page.locator("#receipt-email")).toHaveAttribute(
    "inputmode",
    "email"
  );
  await expect(page.locator("#receipt-email")).toHaveAttribute(
    "autocomplete",
    "email"
  );

  await page.goto("/guardian-withdrawal");
  await expect(page.locator("#guardian-withdrawal-email")).toHaveAttribute(
    "type",
    "email"
  );
  await expect(page.locator("#guardian-withdrawal-email")).toHaveAttribute(
    "inputmode",
    "email"
  );
  await expect(page.locator("#guardian-withdrawal-email")).toHaveAttribute(
    "autocomplete",
    "email"
  );
});

test("coarse pointers expand checkbox/radio and skip-link targets without desktop change", async ({
  browser,
}, testInfo) => {
  const { baseURL, storageState } = testInfo.project.use;
  const coarseContext = await browser.newContext({
    baseURL,
    storageState,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await coarseContext.newPage();
    await page.goto("/donate");
    await expect(
      page.locator('main input[type="checkbox"]').first()
    ).toBeVisible();
    const coarse = await page.evaluate(() => {
      const isCoarse = window.matchMedia("(pointer: coarse)").matches;
      const skip = document.querySelector<HTMLAnchorElement>('a[href="#main"]');
      let skipHeight = 0;
      if (skip) {
        skip.focus();
        skipHeight = skip.getBoundingClientRect().height;
        skip.blur();
      }
      const box = document.querySelector<HTMLInputElement>(
        'main input[type="checkbox"]'
      );
      const after = box ? getComputedStyle(box, "::after") : null;
      return {
        isCoarse,
        skipHeight,
        afterWidth: after ? Number.parseFloat(after.width) : 0,
        afterHeight: after ? Number.parseFloat(after.height) : 0,
      };
    });
    expect(coarse.isCoarse).toBe(true);
    expect(coarse.skipHeight).toBeGreaterThanOrEqual(44);
    expect(coarse.afterWidth).toBeGreaterThanOrEqual(44);
    expect(coarse.afterHeight).toBeGreaterThanOrEqual(44);
  } finally {
    await coarseContext.close();
  }

  const fineContext = await browser.newContext({
    baseURL,
    storageState,
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
  });
  try {
    const page = await fineContext.newPage();
    await page.goto("/donate");
    await expect(
      page.locator('main input[type="checkbox"]').first()
    ).toBeVisible();
    const fine = await page.evaluate(() => {
      const isFine = window.matchMedia("(pointer: fine)").matches;
      const box = document.querySelector<HTMLInputElement>(
        'main input[type="checkbox"]'
      );
      return {
        isFine,
        afterContent: box ? getComputedStyle(box, "::after").content : null,
      };
    });
    expect(fine.isFine).toBe(true);
    expect(fine.afterContent).toBe("none");
  } finally {
    await fineContext.close();
  }
});
