import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

/**
 * #378: a mistaken Mark as Reviewed is undone in one click, and reviewed
 * items can be found again and returned to Needs Review.
 */

test.describe("Needs Review - undo a review", () => {
  const CURRENT_MONTH = getCurrentMonth();

  async function seedAndOpen(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-UNDO-${stamp}`;
    const description = `Corner Shop ${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-06`,
      description,
      amount: -18,
      category,
    });
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");
    return description;
  }

  const needsReviewRow = (page: Page, description: string) =>
    page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: description });

  async function markReviewed(page: Page, description: string) {
    await needsReviewRow(page, description)
      .locator(".transaction-checkbox")
      .check();
    await page
      .locator('#needs-review-section [data-action="mark-reviewed"]')
      .click();
    await expect(needsReviewRow(page, description)).toHaveCount(0);
  }

  test("Undo right after Mark as Reviewed returns the item", async ({
    page,
  }) => {
    const description = await seedAndOpen(page, "undo");

    await markReviewed(page, description);

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Marked 1 item as reviewed");
    await notice.getByRole("button", { name: "Undo" }).click();

    await expect(needsReviewRow(page, description)).toHaveCount(1);
    await expect(notice).toHaveCount(0);
  });

  test("the Undo notice leaves once the undo window has passed (#284)", async ({
    page,
  }) => {
    await page.clock.install();
    const description = await seedAndOpen(page, "expiry");
    await markReviewed(page, description);

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Undo" }).blur();
    await page.clock.fastForward(10_001);

    await expect(notice).toHaveCount(0);
    await expect(needsReviewRow(page, description)).toHaveCount(0);
  });

  test("a reviewed item can be shown and returned to Needs Review", async ({
    page,
  }) => {
    const description = await seedAndOpen(page, "show");
    await markReviewed(page, description);

    const reviewed = page.getByTestId("reviewed-items");
    // #1715: the rows arrive when the list opens, not with the page.
    await expect(reviewed.getByTestId("txn-row")).toHaveCount(0);
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/reviewed") && resp.ok()),
      reviewed.locator("summary").click(),
    ]);
    await expect(reviewed.locator("summary")).toHaveText(
      /Show reviewed \(\d+\)/,
    );
    const reviewedRow = reviewed.getByTestId("txn-row").filter({ hasText: description });
    await expect(reviewedRow).toBeVisible();

    await reviewedRow
      .getByRole("button", { name: "Return to Needs Review" })
      .click();

    await expect(needsReviewRow(page, description)).toHaveCount(1);
    await expect(
      reviewed.getByTestId("txn-row").filter({ hasText: description }),
    ).toHaveCount(0);
  });

  test("a reviewed list that fails to load says so in the list (#1715)", async ({ page }) => {
    const description = await seedAndOpen(page, "reviewed-error");
    await markReviewed(page, description);
    await page.route("**/api/needs-review/**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/html",
        body: '<div class="alert alert-error" role="alert" data-testid="request-error">Something went wrong. Try again.</div>',
      }),
    );

    const reviewed = page.getByTestId("reviewed-items");
    await reviewed.locator("summary").click();

    await expect(reviewed.getByRole("alert")).toHaveText("Something went wrong. Try again.");
    await expect(reviewed.locator(".loading-placeholder")).toHaveCount(0);
  });

  test("a reviewed list that can't reach the server says so in the list (#1715)", async ({ page }) => {
    const description = await seedAndOpen(page, "reviewed-offline");
    await markReviewed(page, description);
    await page.route("**/api/needs-review/**", (route) => route.abort());

    const reviewed = page.getByTestId("reviewed-items");
    await reviewed.locator("summary").click();

    await expect(reviewed.getByRole("alert")).toContainText("Couldn't reach fi-fore");
  });

  test("a failed reload leaves no Undo notice for a later visit (#443)", async ({
    page,
  }) => {
    const description = await seedAndOpen(page, "failed-reload");
    await needsReviewRow(page, description)
      .locator(".transaction-checkbox")
      .check();

    await page.route("**/days?**", (route) => route.abort());
    await page
      .locator('#needs-review-section [data-action="mark-reviewed"]')
      .click();
    await expect(page.getByTestId("needs-review-error")).toContainText(
      "didn't refresh",
    );
    await page.unroute("**/days?**");

    await withHtmxSwap(page, async () => {
      await page
        .getByTestId("nav-bar")
        .getByTestId("nav-item-transactions")
        .click();
    });
    await expect(page.locator(".reconciliation-container")).toHaveCount(0);
    await withHtmxSwap(page, async () => {
      await page.locator('.nav-bar a[hx-get="/days"]').click();
    });
    await expect(page.locator(".reconciliation-container")).toHaveCount(1);
    await expect(needsReviewRow(page, description)).toHaveCount(0);
    await expect(page.getByTestId("undo-notice")).toHaveCount(0);
  });

  test("Back after leaving does not restore the Undo notice (#443)", async ({
    page,
  }) => {
    const description = await seedAndOpen(page, "history");
    await markReviewed(page, description);
    await expect(page.getByTestId("undo-notice")).toBeVisible();

    await page
      .getByTestId("nav-bar")
      .getByTestId("nav-item-transactions")
      .click();
    await expect(page.locator(".reconciliation-container")).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(".reconciliation-container")).toHaveCount(1);
    await expect(page.getByTestId("undo-notice")).toHaveCount(0);
  });
});
