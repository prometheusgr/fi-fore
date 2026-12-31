import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Navigation bar presence", () => {
  test("the horizontal nav bar is visible on a full page load", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();
  });
});
