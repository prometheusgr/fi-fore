import { test, expect } from "./fixtures";
import { planRow, planRowAction } from "./helpers/planItems";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";

const monthLabel = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
  });
};

test.describe("New forecast starts at its oldest matching month (#533)", () => {
  const CATEGORY = `E2E-Start-${Date.now()}`;
  const DESCRIPTION = `Iron Gym ${Date.now()}`;
  const current = getCurrentMonth();
  const lastMonth = getPreviousMonth(current);
  const twoMonthsAgo = getPreviousMonth(lastMonth);

  test.beforeEach(async ({ page }) => {
    await createCategory(page, CATEGORY);
    for (const month of [twoMonthsAgo, lastMonth, current]) {
      await createTransaction(page, {
        date: `${month}-03`,
        description: DESCRIPTION,
        amount: -42.5,
        category: CATEGORY,
      });
    }
  });

  test("create pre-fills the start with evidence, and the edited start is kept", async ({ page }) => {
    await page.goto(`/api/forecasts?applies=${current}`);
    await page.getByTestId("plan-add").click();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toBeVisible();

    await modal.getByLabel("Category *").selectOption(CATEGORY);
    await modal.getByLabel("Transaction matching text").fill(DESCRIPTION);
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/start-suggestion")),
      modal.getByLabel("Amount *").fill("-42.50").then(() => modal.getByLabel("Amount *").blur()),
    ]);

    const start = modal.getByLabel("Starting Month");
    await expect(start).toHaveValue(twoMonthsAgo);
    const evidence = modal.getByTestId("forecast-start-evidence");
    await expect(evidence).toBeVisible();
    await expect(evidence.getByRole("listitem")).toHaveCount(3);
    await expect(evidence).toContainText(DESCRIPTION);
    await expect(modal.getByTestId("forecast-start-lifespan")).toHaveText(
      `Starts ${monthLabel(twoMonthsAgo)} · runs until cancelled`,
    );

    await start.fill(lastMonth);
    await expect(modal.getByTestId("forecast-start-lifespan")).toHaveText(
      `Starts ${monthLabel(lastMonth)} · runs until cancelled`,
    );

    await Promise.all([
      page.waitForResponse(
        (resp) => resp.url().includes("/api/forecasts") && resp.request().method() === "GET",
      ),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);

    // The edited start is kept: the line is Not due the month before it, and Edit reopens with it.
    await page.goto(`/api/forecasts?month=${twoMonthsAgo}&category=${encodeURIComponent(CATEGORY)}`);
    await expect(planRow(page, CATEGORY)).toHaveAttribute("data-state", "not-due");
    await page.goto(`/api/forecasts?category=${encodeURIComponent(CATEGORY)}`);
    await expect(planRow(page, CATEGORY).locator('[data-fact="frequency"]')).toContainText("Monthly");
    await expect(planRow(page, CATEGORY).locator('[data-fact="frequency"]')).not.toContainText("from");
    await planRowAction(page, "Edit", CATEGORY);
    await expect(modal.getByLabel("Starting Month")).toHaveValue(lastMonth);
  });
});
