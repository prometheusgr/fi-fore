import { test, expect } from "./fixtures";
import { planRowAction } from "./helpers/planItems";
import { createCategory, createForecast } from "./helpers/test-data";

const API_MESSAGE = "Start month must not be after the end month";

test.describe("Forecast modal: API error message (#1351)", () => {
  test("save shows the API error.message in the modal", async ({ page }) => {
    await page.route("**/api/forecast/items", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: API_MESSAGE, code: "BAD_REQUEST" } }),
      });
    });
    const category = `E2E-ERR-S-${Date.now()}`;
    await createCategory(page, category);
    await page.goto("/api/forecasts");
    await page.getByTestId("plan-add").click();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toBeVisible();
    await modal.getByTestId("forecast-category-select").selectOption(category);
    await modal.locator("#forecast-amount").fill("-10");

    await modal.locator('button[type="submit"]').click();
    await expect(modal.getByTestId("forecast-error")).toHaveText(`Couldn't create plan item: ${API_MESSAGE}`);
    await expect(modal).toBeVisible();
  });

  test("a failed delete shows the API error.message on the page, with no dialog", async ({ page }) => {
    const category = `E2E-ERR-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -5, frequency: "monthly" });
    await page.route("**/api/forecast/items/*", async (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "Forecast item not found", code: "NOT_FOUND" } }),
      });
    });
    await page.goto("/api/forecasts");
    const messages: string[] = [];
    page.on("dialog", (d) => {
      messages.push(d.message());
      void d.accept();
    });
    await planRowAction(page, "Delete", category);
    await expect(page.getByTestId("plan-error")).toHaveText("Forecast item not found");
    expect(messages).toEqual([]);
  });
});
