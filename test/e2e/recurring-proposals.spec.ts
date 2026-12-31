import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { getCurrentMonth, getPreviousMonth } from "./helpers/test-data";
import { csvFile, importFileFor, seedImportAccount } from "./helpers/import";

// #507: after an import, recurring charges the plan lacks show in Plan items' From your history (#2462); Add, Dismiss, Undo.

function monthsBack(count: number): string[] {
  const months: string[] = [];
  let month = getCurrentMonth();
  for (let i = 0; i < count; i++) {
    month = getPreviousMonth(month);
    months.unshift(month);
  }
  return months;
}

function historyCsv() {
  const rows = monthsBack(3).flatMap((month) => [`${month}-05,"Gym Club 0042","Fitness",-45`, `${month}-12,"City Power","Utilities",-160`]);
  rows.push(`${monthsBack(1)[0]}-20,"Furniture Barn","Furniture",-900`);
  return csvFile(["Date,Description,Category,Amount", ...rows]);
}

async function importHistory(page: Page): Promise<void> {
  await importFileFor(page, await seedImportAccount(page, "Recurring Checking", "cash"), historyCsv());
}

const row = (page: Page, label: string) => page.locator('[data-group-key="history"]').getByTestId("txn-row").filter({ hasText: label });
const planRow = (page: Page, label: string) => page.locator('[data-group-key]:not([data-group-key="history"])').getByTestId("txn-row").filter({ hasText: label });

test.describe("Recurring items from imported history (#507, #2462)", () => {
  test("the import result counts them and links From your history, each row with how often it was seen", async ({ page }) => {
    await importHistory(page);
    await expect(page.getByTestId("import-recurring-link")).toHaveText("2 repeating charges aren't in your plan ›");

    await Promise.all([page.waitForURL("**/api/forecasts?show=history"), page.getByTestId("import-recurring-link").click()]);
    await expect(page.getByRole("heading", { level: 1, name: "Plan items" })).toBeVisible();
    await expect(page.getByTestId("plan-show").locator('[data-show="history"]')).toHaveText(/From your history 2/);
    await expect(row(page, "Furniture Barn")).toHaveCount(0);
    await expect(row(page, "Gym Club")).toContainText("-$45.00");
    await expect(row(page, "Gym Club")).toContainText("Not in the plan · seen 3 times");

    await row(page, "Gym Club").getByText("Not in the plan · seen 3 times").click();
    await expect(row(page, "Gym Club").getByTestId("history-evidence").getByRole("listitem")).toHaveCount(3);
  });

  test("Add puts it in the plan in place, and Undo takes it out", async ({ page }) => {
    await importHistory(page);
    await page.goto("/api/forecasts");

    await withHtmxSwap(page, () => page.getByRole("button", { name: "Add Gym Club to your plan" }).click());
    await expect(row(page, "Gym Club")).toHaveCount(0);
    await expect(page.getByTestId("undo-notice")).toContainText("Added to your plan.");
    await expect(planRow(page, "Gym Club")).toHaveCount(1);

    await withHtmxSwap(page, () => page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click());
    await expect(row(page, "Gym Club")).toHaveCount(1);
    await expect(planRow(page, "Gym Club")).toHaveCount(0);
  });

  test("Dismiss under ⋯ keeps it out after a reload, and Undo brings it back", async ({ page }) => {
    await importHistory(page);
    await page.goto("/api/forecasts?show=history");

    const dismiss = async () => {
      await row(page, "City Power").getByRole("button", { name: /Other actions/ }).click();
      await withHtmxSwap(page, () => row(page, "City Power").getByRole("menuitem", { name: "Dismiss" }).click());
    };
    await dismiss();
    await expect(row(page, "City Power")).toHaveCount(0);
    await expect(page.getByTestId("undo-notice")).toContainText("Dismissed City Power.");

    await withHtmxSwap(page, () => page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click());
    await expect(row(page, "City Power")).toHaveCount(1);

    await dismiss();
    await page.reload();
    await expect(row(page, "City Power")).toHaveCount(0);
    await expect(row(page, "Gym Club")).toHaveCount(1);
  });

  test("the old Recurring page lands on From your history", async ({ page }) => {
    await importHistory(page);
    await page.goto("/api/forecasts/recurring");
    await expect(page).toHaveURL(/\/api\/forecasts\?show=history$/);
    await expect(row(page, "Gym Club")).toHaveCount(1);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the list fits the width with no sideways scroll", async ({ page }) => {
      await importHistory(page);
      await page.goto("/api/forecasts?show=history");
      await expect(row(page, "Gym Club")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
