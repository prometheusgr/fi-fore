import { test, expect } from "./fixtures";
import { createCategory } from "./helpers/test-data";
import type { Page } from "@playwright/test";
import { planRow, planRowAction } from "./helpers/planItems";

// A bill every N months lands only in matching months, set on create and edit (#1362).

// Plan items lists every line in every month; a month the line skips reads Not due (#2462).
async function stateIn(page: Page, month: string, category: string) {
  await page.goto(`/api/forecasts?month=${month}&category=${encodeURIComponent(category)}`);
  return planRow(page, category).getAttribute("data-state");
}

async function forecastPageRow(page: Page, category: string) {
  await page.goto(`/api/forecasts?category=${encodeURIComponent(category)}`);
  return planRow(page, category);
}

test.describe("Forecast item: repeat every N months (#1362)", () => {
  test("an every-2-months bill shows in alternate months and its interval can be edited", async ({ page }) => {
    const category = `E2E-EveryN-${Date.now()}`;
    await createCategory(page, category);

    await page.goto("/api/forecasts?applies=2026-11");
    await page.getByTestId("plan-add").click();
    const modal = page.getByTestId("forecast-modal");
    await modal.getByTestId("forecast-category-select").selectOption(category);
    await modal.getByLabel("Amount *").fill("-80");
    await modal.getByLabel("Frequency *").selectOption({ label: "Every few months" });
    await expect(modal.getByLabel("Repeats every (months) *")).toBeVisible();
    await modal.getByLabel("Repeats every (months) *").fill("2");
    await modal.getByLabel("First month *").fill("2026-11");
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/items") && resp.request().method() === "POST"),
      modal.locator('button[type="submit"]').click(),
    ]);

    expect(await stateIn(page, "2026-11", category)).not.toBe("not-due");
    await expect(await forecastPageRow(page, category)).toContainText("Every 2 months");
    expect(await stateIn(page, "2026-12", category)).toBe("not-due");
    expect(await stateIn(page, "2027-01", category)).not.toBe("not-due");
    await expect(planRow(page, category).getByTestId("plan-row-strip")).toHaveAttribute("aria-label", "Lands in Jan, Mar, May, Jul, Sep, Nov");

    await planRowAction(page, "Edit", category);
    await expect(modal.getByLabel("Frequency *")).toHaveValue("every_n_months");
    await expect(modal.getByLabel("Repeats every (months) *")).toHaveValue("2");
    await modal.getByLabel("Repeats every (months) *").fill("3");
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/items/") && resp.request().method() === "PUT"),
      modal.locator('button[type="submit"]').click(),
    ]);

    expect(await stateIn(page, "2027-01", category)).toBe("not-due");
    expect(await stateIn(page, "2027-02", category)).not.toBe("not-due");
    await expect(await forecastPageRow(page, category)).toContainText("Every 3 months");
  });
});
