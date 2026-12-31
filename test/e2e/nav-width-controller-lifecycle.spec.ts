import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Nav bar controller lifecycle", () => {
  test("the horizontal nav bar is visible and has no resize handle", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();
    await expect(page.locator('[data-testid="nav-resize-handle"]')).toHaveCount(0);
  });
});
