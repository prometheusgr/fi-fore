import { test, expect } from "./fixtures";
import { planRowAction } from "./helpers/planItems";
import { createCategory, createForecast, deleteForecast } from "./helpers/test-data";

test.describe("Edit forecast dialog (#1486)", () => {
  let forecastId: number;

  test.beforeEach(async ({ page, workerBaseURL }) => {
    await createCategory(page, "Dialog Category");
    const forecast = await createForecast(page, {
      category: "Dialog Category",
      amount: -42,
      frequency: "monthly",
      notes: "dialog test",
      account_type: "cash",
      forecast_type: "transaction",
    });
    forecastId = forecast.id;
    await page.goto(`${workerBaseURL}/api/forecasts`);
    await planRowAction(page, "Edit");
  });

  test.afterEach(async ({ page }) => {
    await deleteForecast(page, forecastId);
  });

  test("groups the fields and puts the cursor in Amount", async ({ page }) => {
    const modal = page.locator("#forecast-modal");
    await expect(modal.getByRole("heading", { name: "Edit plan item" })).toBeVisible();
    for (const group of ["Category", "Amount and frequency", "Timing", "Matching"]) {
      await expect(modal.getByRole("group", { name: group })).toBeVisible();
    }
    await expect(modal.getByLabel("Amount *")).toBeFocused();
    await expect(modal.getByRole("button", { name: "Save changes" })).toBeVisible();
  });

  test("Escape closes the dialog", async ({ page }) => {
    await page.keyboard.press("Escape");
    await expect(page.locator("#forecast-modal")).not.toHaveClass(/active/);
  });

  test("a failed save shows the error in the dialog and keeps it open", async ({ page }) => {
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });
    await page.route("**/api/forecast/items/*", (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({ success: false, error: { message: "Amount is out of range" } }),
          })
        : route.continue(),
    );

    const modal = page.locator("#forecast-modal");
    await modal.getByRole("button", { name: "Save changes" }).click();

    await expect(modal.getByRole("alert").filter({ hasText: "Amount is out of range" })).toBeVisible();
    await expect(modal).toHaveClass(/active/);
    await expect(modal.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(dialogs).toBe(0);
  });
});
