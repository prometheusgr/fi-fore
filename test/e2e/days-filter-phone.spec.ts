import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #2388: the Days account type filter wraps on a phone, no checkbox label runs off the screen.

test.describe("Days account type filter at phone width (#2388)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  for (const width of [320, 390]) {
    test(`filter fits the screen at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/days?tab=cash");
      await page.locator("#account-type-filter-form").waitFor();

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      for (const label of ["Cash", "Credit", "Investment"]) {
        const box = (await page.locator("#account-type-filter-form label", { hasText: label }).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    });
  }
});
