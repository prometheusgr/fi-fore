import { test, expect } from "./fixtures";
import { getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #794: a month with nothing in it gets no praise, only a way to start.
test.describe("Days - empty month (#794)", () => {
  test("an empty household is not told All plan items reconciled", async ({ page }) => {
    await seedOnboardedHousehold(page);

    await page.goto(`/days?month=${getCurrentMonth()}&tab=review`);
    await page.waitForLoadState("networkidle");

    const section = page.locator("#needs-review-section");
    await expect(section).toContainText("Nothing to reconcile yet");
    await expect(section.getByRole("link", { name: "Add plan items" })).toBeVisible();
    await expect(page.getByText("All plan items reconciled")).toHaveCount(0);
  });
});
