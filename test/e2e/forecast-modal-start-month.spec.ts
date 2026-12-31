import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/** #1149: Create Forecast from a row shows the suggested start and the past charges behind it. */

const monthLabel = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
  });
};

test.describe("Create Forecast modal - suggested start month (#1149)", () => {
  const current = getCurrentMonth();
  const lastMonth = getPreviousMonth(current);
  const twoMonthsAgo = getPreviousMonth(lastMonth);
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  test("a Days row pre-fills the start with evidence, and the edited start is saved", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-FMS-${stamp}`;
    const description = `Iron Gym ${stamp}`;
    await createCategory(page, category);
    for (const month of [twoMonthsAgo, lastMonth, current]) {
      await createTransaction(page, {
        date: `${month}-03`,
        description,
        amount: -42.5,
        category,
      });
    }

    await page.goto(`/days?month=${current}`);
    const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
    await expect(row).toBeVisible({ timeout: 5_000 });
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/start-suggestion")),
      chooseOther(row, "Create plan item"),
    ]);

    const modal = page.locator("#forecast-modal");
    const start = modal.getByLabel("Starting Month");
    await expect(start).toHaveValue(twoMonthsAgo);
    const evidence = modal.getByTestId("forecast-start-evidence");
    await expect(evidence).toBeVisible();
    await expect(evidence.getByRole("listitem")).toHaveCount(3);
    await expect(evidence).toContainText(description);
    const lifespan = modal.getByTestId("forecast-start-lifespan");
    await expect(lifespan).toHaveText(`Starts ${monthLabel(twoMonthsAgo)} · runs until cancelled`);

    await start.fill(lastMonth);
    await expect(lifespan).toHaveText(`Starts ${monthLabel(lastMonth)} · runs until cancelled`);

    const [response] = await Promise.all([
      page.waitForResponse(
        (resp) => resp.url().endsWith("/api/forecast/items") && resp.request().method() === "POST",
      ),
      modal.getByRole("button", { name: "Create plan item" }).click(),
    ]);
    const body = await response.json();
    forecastIds.push(body.data.item.id);
    expect(body.data.item.target_month).toBe(lastMonth);
    expect(body.data.matched).toBe(true);
  });

  test("a one-time forecast hides the evidence and lifespan", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-FMS-${stamp}`;
    const description = `Ring ${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-14`, description, amount: -12.5, category });

    await page.goto(`/days?month=${current}`);
    const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/start-suggestion")),
      chooseOther(row, "Create plan item"),
    ]);
    const modal = page.locator("#forecast-modal");
    await expect(modal.getByTestId("forecast-start-evidence")).toBeVisible();

    await modal.getByLabel("Frequency *").selectOption("once");
    await expect(modal.getByLabel("Target Month *")).toHaveValue(current);
    await expect(modal.getByTestId("forecast-start-evidence")).toBeHidden();
    await expect(modal.getByTestId("forecast-start-lifespan")).toBeHidden();
  });
});
