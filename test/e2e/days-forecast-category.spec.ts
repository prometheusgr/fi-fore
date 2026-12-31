import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  deleteForecast,
  getCurrentMonth,
  getNextMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/**
 * #1353: change a forecast's category from its line in the Categories section on Days,
 * in place, for the whole series (default) or for this month only.
 */

const MONTH = getCurrentMonth();
const NEXT = getNextMonth(MONTH);
const VIEW = '[data-testid="category-view"]';

test.describe("Days - change a forecast's category from its line", () => {
  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  async function seed(page: Page, label: string, frequency = "monthly") {
    const stamp = `${label}-${Date.now()}`;
    const oldCategory = `E2E-1353 Old ${stamp}`;
    const newCategory = `E2E-1353 New ${stamp}`;
    await createCategory(page, oldCategory);
    await createCategory(page, newCategory);
    const forecast = await createForecast(page, {
      category: oldCategory,
      amount: -120,
      frequency,
      target_month: MONTH,
      notes: `Edison ${stamp}`,
    });
    forecastIds.push(forecast.id);
    return { stamp, oldCategory, newCategory, forecast };
  }

  const categoryRow = (page: Page, category: string) =>
    page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category });

  async function openDays(page: Page, month = MONTH) {
    await page.goto(`/days?month=${month}&tab=categories`);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
  }

  async function expand(page: Page, category: string) {
    await categoryRow(page, category).getByTestId("category-toggle").click();
  }

  const forecastButton = (page: Page, id: number) =>
    page.locator(`${VIEW} [data-testid="forecast-category-button"][data-forecast-id="${id}"]`);

  const pickerOf = (page: Page) =>
    page.locator(`${VIEW} [data-testid="forecast-category-picker"]`);

  async function openPicker(page: Page, id: number, category: string) {
    await forecastButton(page, id).click();
    const picker = pickerOf(page);
    await expect(picker).toBeVisible();
    await expect(
      picker.getByTestId("forecast-category-select").locator(`option[value="${category}"]`),
    ).toHaveCount(1);
    return picker;
  }

  test("moving the series updates both sections in place and persists", async ({ page }) => {
    const { stamp, oldCategory, newCategory, forecast } = await seed(page, "series");
    await openDays(page);
    await expect(categoryRow(page, oldCategory).getByTestId("category-plan")).toContainText("120");
    await expect(categoryRow(page, newCategory)).toHaveCount(0);
    await expand(page, oldCategory);

    const picker = await openPicker(page, forecast.id, newCategory);
    await expect(picker.getByRole("radio", { name: /whole series/i })).toBeChecked();
    await expect(picker.getByRole("radio", { name: /this month only/i })).not.toBeChecked();
    await picker.getByTestId("forecast-category-select").selectOption(newCategory);

    const patched = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/forecast/items/${forecast.id}/category`) &&
        r.request().method() === "PATCH",
    );
    const refreshed = page.waitForResponse((r) => r.url().includes("/api/category-view/"));
    await picker.getByTestId("forecast-category-save").click();
    const response = await patched;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toEqual({
      category: newCategory,
      scope: "series",
      month: MONTH,
    });
    await refreshed;

    await expect(categoryRow(page, oldCategory)).toHaveCount(0);
    await expect(categoryRow(page, newCategory).getByTestId("category-plan")).toContainText("120");
    await expect(
      page.locator(`${VIEW} [data-testid="category-item"]`).filter({ hasText: `Edison ${stamp}` }),
    ).toBeVisible();
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(1);
    await expect(forecastButton(page, forecast.id)).toBeFocused();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(categoryRow(page, oldCategory)).toHaveCount(0);
    await expect(categoryRow(page, newCategory).getByTestId("category-plan")).toContainText("120");
    const stored = (await (await page.request.get(`/api/forecast/items/${forecast.id}`)).json()).data
      .item;
    expect(stored.category).toBe(newCategory);
    expect(Number(stored.amount)).toBe(-120);
    expect(stored.frequency).toBe("monthly");
  });

  test("this month only leaves next month in the old category", async ({ page }) => {
    const { stamp, oldCategory, newCategory, forecast } = await seed(page, "month");
    await openDays(page);
    await expand(page, oldCategory);

    const picker = await openPicker(page, forecast.id, newCategory);
    await picker.getByTestId("forecast-category-select").selectOption(newCategory);
    await picker.getByRole("radio", { name: /this month only/i }).check();
    const refreshed = page.waitForResponse((r) => r.url().includes("/api/category-view/"));
    await picker.getByTestId("forecast-category-save").click();
    await refreshed;

    // The skipped month stays visible under the old category as a reviewed line, outside its plan.
    await expect(categoryRow(page, oldCategory).getByTestId("category-plan")).toHaveText("—");
    await expect(categoryRow(page, newCategory).getByTestId("category-plan")).toContainText("120");

    await openDays(page, NEXT);
    await expect(categoryRow(page, oldCategory).getByTestId("category-plan")).toContainText("120");
    await expect(categoryRow(page, newCategory)).toHaveCount(0);

    // The one-month copy is a separate forecast; clean it up too.
    const items = (await (await page.request.get("/api/forecast/items")).json()).data.items;
    for (const item of items) {
      if (item.notes === `Edison ${stamp}` && item.id !== forecast.id) forecastIds.push(item.id);
    }
  });

  test("a one-time forecast offers no scope choice", async ({ page }) => {
    const { oldCategory, newCategory, forecast } = await seed(page, "once", "once");
    await openDays(page);
    await expand(page, oldCategory);
    const picker = await openPicker(page, forecast.id, newCategory);
    await expect(picker.getByRole("radio")).toHaveCount(0);
  });

  test("Cancel closes the picker and returns focus to the button", async ({ page }) => {
    const { oldCategory, newCategory, forecast } = await seed(page, "cancel");
    await openDays(page);
    await expand(page, oldCategory);
    const picker = await openPicker(page, forecast.id, newCategory);
    await picker.getByTestId("forecast-category-cancel").click();
    await expect(picker).toHaveCount(0);
    await expect(forecastButton(page, forecast.id)).toBeFocused();
  });

  test("a failed save keeps the picker and says so", async ({ page }) => {
    const { oldCategory, newCategory, forecast } = await seed(page, "fail");
    await openDays(page);
    await expand(page, oldCategory);
    await page.route("**/api/forecast/items/*/category", (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "Nope" } }),
      }),
    );
    const picker = await openPicker(page, forecast.id, newCategory);
    await picker.getByTestId("forecast-category-select").selectOption(newCategory);
    await picker.getByTestId("forecast-category-save").click();
    await expect(picker.getByRole("alert")).toContainText("Couldn't change category");
    await expect(categoryRow(page, oldCategory)).toHaveCount(1);
  });

  test("a failed refresh says the category saved but the view didn't refresh", async ({ page }) => {
    const { oldCategory, newCategory, forecast } = await seed(page, "refresh-fail");
    await openDays(page);
    await expand(page, oldCategory);
    const picker = await openPicker(page, forecast.id, newCategory);
    await picker.getByTestId("forecast-category-select").selectOption(newCategory);
    await page.route("**/api/category-view/**", (route) =>
      route.fulfill({ status: 500, body: "boom" }),
    );
    await picker.getByTestId("forecast-category-save").click();
    await expect(page.getByText("Category saved, but the view didn't refresh")).toBeVisible();
  });

  test("controller lifecycle: no inline handlers, and re-binding after a swap saves once", async ({
    page,
  }) => {
    const { oldCategory, newCategory, forecast } = await seed(page, "lifecycle");
    await openDays(page);
    await expand(page, oldCategory);
    await expect(page.locator(`${VIEW} [onclick], ${VIEW} [onchange]`)).toHaveCount(0);

    // An unrelated swap runs init again; the next save must still fire exactly once.
    await page.evaluate(() => document.dispatchEvent(new CustomEvent("htmx:afterSwap")));
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes("/category")) patches++;
    });
    const picker = await openPicker(page, forecast.id, newCategory);
    await expect(pickerOf(page)).toHaveCount(1);
    await picker.getByTestId("forecast-category-select").selectOption(newCategory);
    const refreshed = page.waitForResponse((r) => r.url().includes("/api/category-view/"));
    await picker.getByTestId("forecast-category-save").click();
    await refreshed;
    await expect(categoryRow(page, newCategory)).toHaveCount(1);
    expect(patches).toBe(1);
  });
});
