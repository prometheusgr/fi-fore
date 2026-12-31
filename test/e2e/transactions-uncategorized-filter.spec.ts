import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
  setCategoryBucket,
} from "./helpers/test-data";

/**
 * #854: the Transactions page category filter lists "Uncategorized" and
 * picking it lists exactly the rows with no category, alongside the month and
 * account filters, and the list stays right after a row edit.
 */

const OPTION = 'select#category option[value="__no_category__"]';

test.describe("Transactions - Uncategorized category filter", () => {
  const MONTH = getCurrentMonth();
  const LAST_MONTH = getPreviousMonth(MONTH);

  /**
   * Two unfiled rows (one this month, one last) plus a lookalike whose category is
   * filed, so a substring match would show it here and an exact one would not.
   */
  async function seed(page: Page) {
    await seedOnboardedHousehold(page);
    const stamp = Date.now();
    const account = `E2E-UNC-${stamp}`;
    const lookalikeCategory = `Uncategorized ${stamp}`;
    await createCategory(page, lookalikeCategory);
    const created = await page.request.post("/api/accounts", {
      data: { name: account, account_type: "cash" },
    });
    if (!created.ok()) throw new Error(`Could not create the account: HTTP ${created.status()}`);

    await page.request.post("/api/transactions", {
      data: { date: `${MONTH}-01`, account, description: `unfiled ${stamp}`, amount: -11 },
    });
    await page.request.post("/api/transactions", {
      data: { date: `${LAST_MONTH}-15`, account, description: `older unfiled ${stamp}`, amount: -11 },
    });
    const lookalike = await page.request.post("/api/transactions", {
      data: { date: `${MONTH}-02`, account, description: `lookalike ${stamp}`, amount: -11 },
    });
    const lookalikeId = (await lookalike.json()).data.transaction.id as number;

    // File the lookalike's category under a bucket, then the lookalike row under that category: the
    // app's own calls, so the two rows differ only in being filed.
    await setCategoryBucket(page, lookalikeCategory, "Wants");
    const moved = await page.request.patch(`/api/transactions/${lookalikeId}/category`, {
      data: { category: lookalikeCategory },
    });
    if (!moved.ok()) throw new Error(`Could not categorize the lookalike: HTTP ${moved.status()}`);
    return { stamp, account, lookalikeCategory };
  }

  const rows = (page: Page) => page.getByTestId("txn-row");

  test("lists Uncategorized and returns exactly the rows with no category", async ({
    page,
  }) => {
    const { stamp } = await seed(page);

    await page.goto("/api/transactions");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Filters" }).click();

    const option = page.locator(OPTION);
    await expect(option).toHaveCount(1);
    await expect(option).toHaveText("Uncategorized");

    await page.selectOption("select#category", "__no_category__");
    await expect(page).toHaveURL(/category=__no_category__/);
    await expect(page.locator("select#category")).toHaveValue("__no_category__");

    await expect(page.getByText(`unfiled ${stamp}`, { exact: true })).toHaveCount(1);
    await expect(page.getByText(`older unfiled ${stamp}`, { exact: true })).toHaveCount(1);
    // Filed under a category whose name merely contains the other's: never a substring match (#791).
    await expect(page.getByText(`lookalike ${stamp}`, { exact: true })).toHaveCount(0);
  });

  test("keeps the filter through a reload and Back", async ({ page }) => {
    await page.goto("/api/transactions");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Filters" }).click();
    await page.selectOption("select#category", "__no_category__");
    await expect(page).toHaveURL(/category=__no_category__/);

    await page.reload();
    await expect(page.locator("select#category")).toHaveValue("__no_category__");

    await page.goto("/api/transactions");
    await page.waitForLoadState("networkidle");
    await page.goBack();
    await expect(page.locator("select#category")).toHaveValue("__no_category__");
  });

  test("works with the month and account filters", async ({ page }) => {
    const { stamp, account } = await seed(page);

    await page.goto(
      `/api/transactions?category=__no_category__&dateFrom=${MONTH}-01&dateTo=${MONTH}-28&account=${encodeURIComponent(account)}`,
    );
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(`unfiled ${stamp}`, { exact: true })).toHaveCount(1);
    await expect(page.getByText(`older unfiled ${stamp}`, { exact: true })).toHaveCount(0);
    await expect(page.locator("select#category")).toHaveValue("__no_category__");
    await expect(page.locator("select#account")).toHaveValue(account);

    await page.goto(
      `/api/transactions?category=__no_category__&dateFrom=${LAST_MONTH}-01&dateTo=${LAST_MONTH}-28&account=${encodeURIComponent(account)}`,
    );
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(`older unfiled ${stamp}`, { exact: true })).toHaveCount(1);
    await expect(page.getByText(`unfiled ${stamp}`, { exact: true })).toHaveCount(0);
  });

  test("a row filed under a bucket leaves the list after an edit", async ({ page }) => {
    const { stamp, lookalikeCategory } = await seed(page);

    await page.goto(
      `/api/transactions?category=__no_category__&description=${encodeURIComponent(`unfiled ${stamp}`)}`,
    );
    await page.waitForLoadState("networkidle");

    const row = rows(page).first();
    await expect(row).toContainText(`unfiled ${stamp}`);
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(lookalikeCategory);
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes("/category") && resp.request().method() === "PATCH" && resp.ok(),
      ),
      row.locator('[data-testid="txn-row-save"]').click(),
    ]);

    // Filing a row is the offer's trigger (docs/CATEGORY_RULES_SPEC.md › Flow); it loads after the PATCH (#1345).
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(`unfiled ${stamp}`, { exact: true })).toHaveCount(0);
    await expect(page.locator("select#category")).toHaveValue("__no_category__");
  });
});
