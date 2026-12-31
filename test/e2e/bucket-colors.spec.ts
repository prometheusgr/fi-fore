import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #2380: Needs petrol, Wants deep violet, Savings orchid on every bucket badge and bar (was #1252).

test.describe("Bucket colors (#1252, #2380)", () => {
  test("Budget rules shows Needs petrol, Wants deep violet, Savings orchid", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/budget-rules/config");

    const badge = (name: string) => page.locator(".rule-category-badge", { hasText: new RegExp(`^\\s*${name}:`) }).first();
    await expect(badge("Needs")).toHaveCSS("background-color", "rgb(34, 92, 96)");
    await expect(badge("Wants")).toHaveCSS("background-color", "rgb(101, 57, 143)");
    await expect(badge("Savings")).toHaveCSS("background-color", "rgb(181, 83, 134)");
    await expect(badge("Savings")).toHaveCSS("color", "rgb(255, 255, 255)");
  });
});
