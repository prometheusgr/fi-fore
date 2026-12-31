import { test, expect } from "./fixtures";
import { pageEmptyState, pageEmptyStateAction } from "./helpers/empty-state";
import { withHtmxSwap } from "./helpers/htmx";
import {
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/**
 * #504: on an empty database Week (Days), Month, Year and the Mix lens each show
 * one line and one primary action. Every test starts on a fresh database.
 */

const action = (page: import("@playwright/test").Page) =>
  pageEmptyStateAction(page);

test.describe("Empty states on a fresh database (#504)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("Week: the sidebar's sync box says there are no transactions and its action opens Import (#2341)", async ({ page }) => {
    await page.goto("/days");
    const box = page.getByTestId("nav-account-summary").getByTestId("sync-box");
    await expect(box.getByTestId("sync-box-headline")).toHaveText("No transactions yet");
    await expect(box.getByRole("button", { name: "Import" })).toBeVisible();
    await withHtmxSwap(page, () => box.getByRole("button", { name: "Import" }).click());
    await expect(page).toHaveURL(/\/api\/import$/);
  });

  test("Plan items with none asks for one and its action opens the forecast editor", async ({ page }) => {
    await page.goto("/api/forecasts");
    await expect(pageEmptyState(page)).toContainText(
      "No plan items yet. Add the bills and income you expect to plan around.",
    );
    // The bar's + Add plan item is the one primary; the empty state offers the spreadsheet import beside it (#2462).
    await expect(action(page)).toHaveText("Import from a spreadsheet");
    await expect(page.getByRole("button", { name: "+ Add plan item" })).toHaveCount(1);
    await page.getByTestId("plan-add").click();
    await expect(page.locator("#forecast-modal")).toHaveClass(/active/);
  });

  test("Month: Mix with no data asks for an import", async ({ page }) => {
    await page.goto("/api/month/mix");
    await expect(pageEmptyState(page)).toContainText(
      "Import transactions to see your 50/30/20.",
    );
    await expect(action(page)).toHaveText("Import");
    await withHtmxSwap(page, () => action(page).click());
    await expect(page).toHaveURL(/\/api\/import$/);
  });

  test("Month with no months to show asks for an import instead of drawing empty charts (#2432)", async ({ page }) => {
    await page.goto("/api/month");
    await expect(pageEmptyState(page)).toContainText("Import transactions to see your months side by side.");
    await expect(action(page)).toHaveText("Import");
    await expect(page.getByTestId("month-overview-canvas")).toHaveCount(0);
  });

  test("Year asks for plan items", async ({ page }) => {
    await page.goto("/years");
    await expect(pageEmptyState(page)).toContainText(
      "Your year fills in once your plan has recurring items.",
    );
    await expect(action(page)).toHaveText("Add a plan item");
  });

  test("Mix with actuals but no plan shows the ratio and the way to add a plan", async ({ page }) => {
    await createTransaction(page, {
      date: `${getCurrentMonth()}-02`,
      description: "E2E mix actual",
      amount: -40,
      category: "Groceries",
    });
    await page.goto("/api/month/mix");
    await expect(page.getByTestId("mix-actual")).toBeVisible();
    const note = page.getByTestId("mix-no-plan");
    await expect(note).toContainText("The plan ratio appears once you add plan items.");
    await expect(note.getByTestId("empty-state-action")).toHaveText("Add plan items");
    await withHtmxSwap(page, () => note.getByTestId("empty-state-action").click());
    await expect(page).toHaveURL(/\/api\/forecasts\?applies=/);
  });
});
