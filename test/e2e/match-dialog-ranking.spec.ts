import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { suggestedRow } from "./helpers/needs-review";
import { planRowAction } from "./helpers/planItems";

// #1634: Find Match ranks with scoreMatch, so its first candidate is the one Needs Review suggests.

const MONTH = getCurrentMonth();

// Same-category charge 10% off beats an exact amount in another category: scoreMatch weighs category, the old browser scorer did not.
async function seed(page: Page, label: string) {
  const stamp = Date.now();
  const category = `E2E-RANK-${label}-${stamp}`;
  const other = `E2E-RANK-OTHER-${label}-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, other);
  const forecast = await createForecast(page, { category, amount: -100, frequency: "monthly", target_month: MONTH, notes: `${label} weekly shop` });
  const best = `MARKET ${label.toUpperCase()} 88`;
  await createTransaction(page, { date: `${MONTH}-05`, description: `CORNER FUEL ${label.toUpperCase()}`, amount: -100, category: other });
  await createTransaction(page, { date: `${MONTH}-06`, description: best, amount: -90, category });
  return { category, forecastId: forecast.id, best };
}

async function firstCandidate(page: Page, open: () => Promise<unknown>) {
  await Promise.all([page.waitForResponse((resp) => resp.url().includes("/available-matches")), open()]);
  const modal = page.getByTestId("match-modal");
  await expect(modal).toBeVisible();
  return (await modal.locator("#match-modal-select option").first().textContent()) ?? "";
}

test.describe("Find Match ranks like Needs Review (#1634)", () => {
  test("Needs Review: the dialog's first candidate is the row's suggested match", async ({ page }) => {
    const { forecastId, best } = await seed(page, "Review");
    await page.goto(`/days?month=${MONTH}`);
    // The plan line sits on its suggested charge's row (#2338).
    const row = suggestedRow(page, forecastId);
    await expect(row).toContainText(best);
    await row.getByTestId("row-other").click();

    const first = await firstCandidate(page, () => row.getByRole("menuitem", { name: "Match plan to another charge" }).click());
    expect(first).toContain(best);
  });

  test("Forecast page: the dialog's first candidate is the same suggested match", async ({ page }) => {
    const { category, best } = await seed(page, "Forecast");
    await page.goto(`/api/forecasts?category=${encodeURIComponent(category)}`);

    expect(await firstCandidate(page, () => planRowAction(page, "Find match", /Forecast weekly shop/))).toContain(best);
  });
});
