import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getPreviousMonth } from "./helpers/test-data";

// #1300 / #2046: Days › Needs Review on the shared row: account and full description always shown,
// forecast, match, transfer and review as text buttons, bucket editable in place, one layout at every width.
// #2127 / #2128: a Reviewed row's category edit updates the Categories section; its picker offers + New Category.

const MONTH = getPreviousMonth();
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const LONG = "AMAZON MKTPLACE PMTS AMZN.COM/BILL WA ORDER 112-5550199-7731122 HOUSEHOLD SUPPLIES AND MORE";
const VIEW = '[data-testid="category-view"]';

async function seed(page: Page) {
  const stamp = Date.now();
  const category = `E2E-2046-${stamp}`;
  const other = `E2E-2046-other-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, other);
  const spend = await createTransaction(page, {
    date: `${MONTH}-05`,
    account: "Visa Gold",
    description: `${LONG} ${stamp}`,
    amount: -42.5,
    category,
  });
  await createForecast(page, { category, amount: -1200, frequency: "once", target_month: MONTH, notes: `Rent ${stamp}` });
  return { stamp, category, other, spend };
}

async function openDays(page: Page) {
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
}

// Categories is its own tab (#2336): an in-place edit keeps the tab bar, then the Categories tab shows the totals.
const markTabBar = (page: Page) =>
  page.locator('[data-controller="days-tabs"]').evaluate((el) => el.setAttribute("data-e2e-kept", "yes"));

async function openCategoriesTab(page: Page) {
  await expect(page.locator('[data-controller="days-tabs"]')).toHaveAttribute("data-e2e-kept", "yes");
  await Promise.all([page.waitForURL(/tab=categories/), page.getByTestId("days-tab-categories").click()]);
}

const needsReviewRow = (page: Page, text: string): Locator =>
  page.locator('#needs-review-section [data-testid="txn-row"][data-surface="needs-review"]').filter({ hasText: text });

const categoryCharges = (page: Page, category: string) =>
  page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category }).getByTestId("category-charges");

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function onScreen(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test.describe("Days › Needs Review on the shared row (#1300, #2046)", () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`at ${viewport.width}px a transaction shows its account, full description and every action, nothing off screen`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const { stamp } = await seed(page);
      await openDays(page);
      const row = needsReviewRow(page, `${LONG} ${stamp}`);

      await expect(row.locator(".txn-row-desc")).toHaveText(`${LONG} ${stamp}`);
      await expect(row.locator('[data-fact="account"]')).toContainText("Visa Gold");
      await expect(row.locator('[data-fact="bucket"]')).toBeVisible();
      await onScreen(page, row.getByRole("button", { name: "Find Match" }));
      // The rest sit under Other (#2338).
      await row.getByTestId("row-other").click();
      for (const name of ["Create plan item", "Mark as transfer", "Mark as reviewed"]) {
        await expect(row.getByRole("menuitem", { name })).toBeVisible();
        await onScreen(page, row.getByRole("menuitem", { name }));
      }
      await onScreen(page, row.locator(".txn-row-amount"));
      await noSideScroll(page);
    });

    test(`at ${viewport.width}px a plan line shows its account and its match actions on screen`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const { stamp } = await seed(page);
      await openDays(page);
      const row = needsReviewRow(page, `Rent ${stamp}`);

      await expect(row).toHaveAttribute("data-kind", "plan");
      await expect(row.locator('[data-fact="account"]')).toBeVisible();
      await onScreen(page, row.getByRole("button", { name: "Find Match" }));
      await onScreen(page, row.getByTestId("row-other"));
      await onScreen(page, row.locator(".txn-row-amount"));
      await noSideScroll(page);
    });
  }

  test("the bucket changes from the keyboard: pencil, choose, Enter; the category takes it and focus returns (#2424)", async ({
    page,
  }) => {
    const { stamp } = await seed(page);
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);
    const pencil = row.getByTestId("transaction-bucket-button");

    await pencil.focus();
    await page.keyboard.press("Enter");
    const select = row.getByTestId("txn-row-picker").getByTestId("txn-row-select");
    await expect(select).toBeFocused();
    await expect(row.getByTestId("txn-row-picker")).toHaveAttribute("data-field", "bucket");
    await expect(row.getByTestId("txn-row-picker").getByText("Bucket", { exact: true })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    const chosen = await select.evaluate((el: HTMLSelectElement) => el.selectedOptions[0].textContent!.trim());
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/category-bucket") && r.request().method() === "PATCH"),
      page.keyboard.press("Enter"),
    ]);

    const fresh = needsReviewRow(page, `${LONG} ${stamp}`);
    await expect(fresh.locator('[data-fact="bucket"] .txn-row-value')).toHaveText(chosen);
    await expect(fresh.locator('[data-fact="bucket"] .txn-row-override')).toHaveCount(0);
    await expect(fresh.getByTestId("transaction-bucket-button")).toBeFocused();
    await expect(fresh.getByTestId("txn-row-picker")).toHaveCount(0);
  });

  test("Every charge of a category: a second row of it moves, and Undo puts both back (#2424)", async ({ page }) => {
    const { stamp, category } = await seed(page);
    await createTransaction(page, { date: `${MONTH}-06`, account: "Visa Gold", description: `SECOND ${stamp}`, amount: -7, category });
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);
    const second = needsReviewRow(page, `SECOND ${stamp}`);
    await expect(second.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("No bucket");

    await row.getByTestId("transaction-bucket-button").click();
    const picker = row.getByTestId("txn-row-picker");
    await expect(picker.getByLabel(`Every ${category} charge`)).toBeChecked();
    await expect(picker.getByTestId("txn-row-bucket-default")).toHaveText(`${category} has no bucket yet`);
    await picker.getByTestId("txn-row-select").selectOption({ label: "Wants" });
    await picker.getByTestId("txn-row-save").click();

    await expect(second.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Wants");
    await expect(row.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Wants");
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`${category} now counts toward Wants · 2 charges.`);

    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(second.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("No bucket");
    await expect(row.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("No bucket");
  });

  test("This charge only overrides just the one row (#2424)", async ({ page }) => {
    const { stamp, category } = await seed(page);
    await createTransaction(page, { date: `${MONTH}-06`, account: "Visa Gold", description: `SECOND ${stamp}`, amount: -7, category });
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);

    await row.getByTestId("transaction-bucket-button").click();
    await row.getByTestId("txn-row-select").selectOption({ label: "Wants" });
    await row.getByLabel("This charge only").check();
    await row.getByTestId("txn-row-save").click();

    await expect(needsReviewRow(page, `${LONG} ${stamp}`).locator(".txn-row-override")).toHaveText("Override");
    await expect(needsReviewRow(page, `SECOND ${stamp}`).locator('[data-fact="bucket"] .txn-row-value')).toHaveText("No bucket");
  });

  test("Escape closes the bucket picker unchanged and returns focus to its pencil", async ({ page }) => {
    const { stamp } = await seed(page);
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);

    await row.getByTestId("transaction-bucket-button").click();
    await expect(row.getByTestId("txn-row-select")).toBeFocused();
    await page.keyboard.press("Escape");

    await expect(row.getByTestId("txn-row-picker")).toHaveCount(0);
    await expect(row.getByTestId("transaction-bucket-button")).toBeFocused();
    await expect(row.locator(".txn-row-override")).toHaveCount(0);
  });

  test("Use default clears the override", async ({ page }) => {
    const { stamp, spend } = await seed(page);
    const buckets = await (await page.request.get(`/api/transaction-rows/${spend.id}/picker?field=bucket`)).text();
    const id = /<option value="(\d+)"/.exec(buckets)![1];
    await page.request.patch(`/api/transactions/${spend.id}/budget-category`, { data: { ruleCategoryId: Number(id) } });
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);
    await expect(row.locator(".txn-row-override")).toHaveText("Override");

    await row.getByTestId("transaction-bucket-button").click();
    await row.getByTestId("txn-row-select").selectOption("");
    await row.getByTestId("txn-row-save").click();

    await expect(needsReviewRow(page, `${LONG} ${stamp}`).locator(".txn-row-override")).toHaveCount(0);
  });

  test("a failed bucket save shows an error in the picker and keeps it open", async ({ page }) => {
    const { stamp } = await seed(page);
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);
    await page.route("**/category-bucket", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, error: { message: "boom" } }) }),
    );

    await row.getByTestId("transaction-bucket-button").click();
    await row.getByTestId("txn-row-select").selectOption({ index: 1 });
    await row.getByTestId("txn-row-save").click();

    await expect(row.getByTestId("txn-row-error")).toContainText("Couldn't change bucket");
    await expect(row.getByTestId("txn-row-picker")).toBeVisible();
    await expect(row.getByTestId("txn-row-save")).toBeEnabled();
  });

  test("a category edit re-renders the row in place without a reload, and Categories shows it (#2336)", async ({
    page,
  }) => {
    const { stamp, category, other } = await seed(page);
    await openDays(page);
    await markTabBar(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);

    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(other);
    await row.getByTestId("txn-row-save").click();

    const moved = needsReviewRow(page, `${LONG} ${stamp}`);
    await expect(moved.locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
    await expect(moved.getByTestId("transaction-category-button")).toBeFocused();

    await openCategoriesTab(page);
    await expect(categoryCharges(page, other)).toHaveText("1");
    await expect(page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category })).toBeVisible();
  });

  test("a category edit on a Reviewed row keeps the list open and focus, and Categories shows it (#2127, #2336)", async ({
    page,
  }) => {
    const { stamp, other, spend } = await seed(page);
    await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
      data: { transaction_ids: [spend.id], forecast_ids: [], month: MONTH },
    });
    await openDays(page);
    await markTabBar(page);
    const list = page.getByTestId("reviewed-items");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
      list.locator("summary").click(),
    ]);
    const row = list.getByTestId("txn-row").filter({ hasText: `${LONG} ${stamp}` });

    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(other);
    await row.getByTestId("txn-row-save").click();

    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
    await expect(list).toHaveAttribute("open", "");
    await expect(row.getByTestId("transaction-category-button")).toBeFocused();

    await openCategoriesTab(page);
    await expect(categoryCharges(page, other)).toHaveText("1");
  });

  test("a Reviewed row's bucket changes in place, with Use default offered (#2128)", async ({ page }) => {
    const { stamp, spend } = await seed(page);
    await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
      data: { transaction_ids: [spend.id], forecast_ids: [], month: MONTH },
    });
    await openDays(page);
    const list = page.getByTestId("reviewed-items");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
      list.locator("summary").click(),
    ]);
    const row = list.getByTestId("txn-row").filter({ hasText: `${LONG} ${stamp}` });

    await row.getByTestId("transaction-bucket-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select.locator("option").first()).toHaveText("Use default");
    await select.selectOption({ index: 1 });
    const chosen = await select.evaluate((el: HTMLSelectElement) => el.selectedOptions[0].textContent!.trim());
    await row.getByLabel("This charge only").check();
    await row.getByTestId("txn-row-save").click();

    await expect(row.locator('[data-fact="bucket"] .txn-row-value')).toHaveText(chosen);
    await expect(row.locator(".txn-row-override")).toHaveText("Override");
    await expect(row.getByTestId("transaction-bucket-button")).toBeFocused();
    await expect(list).toHaveAttribute("open", "");
  });

  test("+ New Category on a Reviewed row creates the category and applies it (#2128)", async ({ page }) => {
    const { stamp, spend } = await seed(page);
    await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
      data: { transaction_ids: [spend.id], forecast_ids: [], month: MONTH },
    });
    await openDays(page);
    const list = page.getByTestId("reviewed-items");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
      list.locator("summary").click(),
    ]);
    const row = list.getByTestId("txn-row").filter({ hasText: `${LONG} ${stamp}` });
    const fresh = `E2E-2128 New ${stamp}`;

    await row.getByTestId("transaction-category-button").click();
    await row.getByRole("button", { name: "+ New Category" }).click();
    await expect(row.getByTestId("txn-row-new-name")).toBeFocused();
    await page.keyboard.type(fresh);
    await page.keyboard.press("Enter");
    await expect(row.getByTestId("txn-row-select")).toHaveValue(fresh);
    await expect(row.getByTestId("txn-row-select")).toBeFocused();
    await row.getByTestId("txn-row-save").click();

    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(fresh);
  });

  test("+ New Category gets a bucket: fi-fore's assumed pick at top level, the parent's named under one (#2424)", async ({ page }) => {
    const { stamp, category } = await seed(page);
    await openDays(page);
    const row = needsReviewRow(page, `${LONG} ${stamp}`);
    const fresh = `E2E-2424 New ${stamp}`;

    await row.getByTestId("transaction-category-button").click();
    await row.getByRole("button", { name: "+ New Category" }).click();
    const form = row.getByTestId("txn-row-new-form");
    const bucket = form.getByLabel("Bucket for the new category");
    await expect(bucket.locator("option").first()).toHaveText("Let fi-fore pick (assumed)");
    await form.getByTestId("txn-row-new-parent").selectOption({ label: category });
    await expect(bucket.locator("option").first()).toHaveText(`Same as ${category} (no bucket)`);
    await form.getByTestId("txn-row-new-parent").selectOption("");
    await form.getByTestId("txn-row-new-name").fill(fresh);
    await form.getByTestId("txn-row-new-add").click();
    await expect(row.getByTestId("txn-row-select")).toHaveValue(fresh);
    await row.getByTestId("txn-row-save").click();

    const chip = needsReviewRow(page, `${LONG} ${stamp}`).locator('[data-fact="bucket"]');
    await expect(chip.locator(".txn-row-value")).toHaveText("Wants");
    await expect(chip.locator(".txn-row-bucket-source")).toHaveText("· assumed");
  });
});
