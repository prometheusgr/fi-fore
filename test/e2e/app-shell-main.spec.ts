import { test, expect } from "./fixtures";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";

test.describe("App shell swap target (#303)", () => {
  test("one #main and one nav bar after load and after nav swaps", async ({
    page,
  }) => {
    await gotoAndWaitForHtmxSettle(page, "/");
    await expect(page.locator(".nav-bar")).toBeVisible();
    await expect(page.locator("#main")).toHaveCount(1);

    for (const name of ["Trends", "Check-in"]) {
      await withHtmxSwap(page, async () => {
        await page
          .locator(".nav-bar")
          .getByRole("link", { name, exact: true })
          .click();
      });
      await page.waitForLoadState("networkidle");
      await expect(page.locator("#main")).toHaveCount(1);
      await expect(page.locator(".nav-bar")).toHaveCount(1);
    }
  });
});
