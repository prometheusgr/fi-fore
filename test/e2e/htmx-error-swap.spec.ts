import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// A failed htmx request shows its message wherever the control lives (#2637).

test.describe("htmx error responses are shown everywhere (#2637)", () => {
  test("Bank Setup: a refused Add Bank shows the message and keeps the page", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/bank-setup");
    await page.getByTestId("bank-name-input").fill("   ");
    await Promise.all([
      page.waitForResponse((resp) => resp.url().endsWith("/api/banks") && resp.status() === 400),
      page.getByTestId("add-bank-btn").click(),
    ]);
    await expect(page.getByTestId("htmx-error")).toContainText("Bank name is required.");
    await expect(page.getByTestId("htmx-error")).toHaveAttribute("role", "alert");
    await expect(page.getByTestId("add-bank-btn")).toBeVisible();
  });

  test("the alert clears when the next request starts", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/bank-setup");
    await page.getByTestId("bank-name-input").fill("   ");
    await page.getByTestId("add-bank-btn").click();
    await expect(page.getByTestId("htmx-error")).toBeVisible();
    await page.getByTestId("bank-name-input").fill("Gone Bank");
    await Promise.all([
      page.waitForResponse((resp) => resp.url().endsWith("/api/banks") && resp.ok()),
      page.getByTestId("add-bank-btn").click(),
    ]);
    await expect(page.getByTestId("htmx-error")).toHaveCount(0);
  });
});
