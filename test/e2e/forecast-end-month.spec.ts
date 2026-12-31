import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, deleteForecast } from "./helpers/test-data";
import { planRow } from "./helpers/planItems";

// A plan line's end month is inclusive: it lands through that month and reads Not due after it (#2462 lists every line).
test.describe("Forecast End Month Feature", () => {
  const UNIQUE_CATEGORY = `E2E-EndMonth-${Date.now()}`;
  let forecastId: number;

  async function stateIn(page: Page, month: string) {
    await page.goto(`/api/forecasts?month=${month}&category=${encodeURIComponent(UNIQUE_CATEGORY)}`);
    return planRow(page, UNIQUE_CATEGORY).getAttribute("data-state");
  }

  async function create(page: Page, over: Record<string, unknown>) {
    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -150,
      frequency: "monthly",
      target_month: "2026-01",
      notes: "Test end month",
      account_type: "cash",
      forecast_type: "transaction",
      ...over,
    });
    forecastId = forecast.id;
  }

  test.beforeEach(async ({ page }) => {
    await createCategory(page, UNIQUE_CATEGORY);
  });

  test.afterEach(async ({ page }) => {
    if (forecastId) await deleteForecast(page, forecastId).catch(() => {});
  });

  test("a monthly line lands from its start month through its end month, inclusive", async ({ page }) => {
    await create(page, { end_month: "2026-03" });
    expect(await stateIn(page, "2026-01")).not.toBe("not-due");
    expect(await stateIn(page, "2026-03")).not.toBe("not-due");
  });

  test("a monthly line is Not due after its end month, and says it ended", async ({ page }) => {
    await create(page, { end_month: "2026-03" });
    expect(await stateIn(page, "2026-04")).toBe("not-due");
    await page.locator('[data-group-key="not-due"] > summary').click();
    await expect(planRow(page, UNIQUE_CATEGORY).getByTestId("plan-row-tag")).toHaveText("Ended");
  });

  test("a line without an end month continues indefinitely", async ({ page }) => {
    await create(page, {});
    expect(await stateIn(page, "2027-12")).not.toBe("not-due");
  });

  test("how often names the end month beside the frequency", async ({ page }) => {
    await create(page, { end_month: "2026-06" });
    await page.goto(`/api/forecasts?category=${encodeURIComponent(UNIQUE_CATEGORY)}`);
    await expect(planRow(page, UNIQUE_CATEGORY).locator('[data-fact="frequency"]')).toContainText("Monthly · until Jun 2026");
  });

  test("a quarterly line respects its end month", async ({ page }) => {
    await create(page, { amount: -300, frequency: "quarterly", end_month: "2026-07" });
    expect(await stateIn(page, "2026-01")).not.toBe("not-due");
    expect(await stateIn(page, "2026-04")).not.toBe("not-due");
    expect(await stateIn(page, "2026-07")).not.toBe("not-due");
    expect(await stateIn(page, "2026-10")).toBe("not-due");
  });
});
