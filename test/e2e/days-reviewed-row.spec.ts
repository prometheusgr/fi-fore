import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createMatch, createTransaction, getPreviousMonth } from "./helpers/test-data";

// #1481: Days › Show reviewed lists each item on the shared row: what it matched, its account and how it was reviewed.

const MONTH = getPreviousMonth();
const PHONE = { width: 390, height: 844 };
const LONG = "WHOLE FOODS MARKET #1523 SAN DIEGO CA 92101 PURCHASE AUTHORIZED ON 11/03 CARD 4421 REF 99887766";

async function markReviewed(page: Page, body: { transaction_ids?: number[]; forecast_ids?: number[] }) {
  const res = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
    data: { transaction_ids: [], forecast_ids: [], month: MONTH, ...body },
  });
  expect(res.ok()).toBe(true);
}

async function seed(page: Page) {
  const stamp = Date.now();
  const category = `E2E-1481-${stamp}`;
  const other = `E2E-1481-other-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, other);
  const spend = await createTransaction(page, {
    date: `${MONTH}-03`,
    account: "Chase Checking",
    description: `${LONG} ${stamp}`,
    amount: -84.12,
    category,
  });
  const gym = await createForecast(page, { category, amount: -50, frequency: "once", target_month: MONTH, notes: `Gym ${stamp}` });
  const power = await createForecast(page, { category, amount: -110, frequency: "once", target_month: MONTH, notes: `Electric ${stamp}` });
  const paid = await createTransaction(page, { date: `${MONTH}-12`, account: "Chase Checking", description: `City Power ${stamp}`, amount: -148, category });
  await createMatch(page, { forecastItemId: power.id, transactionId: paid.id, forecastMonth: MONTH });
  await markReviewed(page, { transaction_ids: [spend.id], forecast_ids: [gym.id] });
  return { stamp, category, other };
}

async function openReviewed(page: Page): Promise<Locator> {
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  const list = page.getByTestId("reviewed-items");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
    list.locator("summary").click(),
  ]);
  await expect(list.getByTestId("reviewed-rows")).toBeVisible();
  return list;
}

const row = (list: Locator, text: string) => list.getByTestId("txn-row").filter({ hasText: text });

test.describe("Days › Show reviewed on the shared row (#1481)", () => {
  test("a reviewed transaction shows its full description, date, account, category, match and how it was reviewed", async ({ page }) => {
    const { stamp, category } = await seed(page);
    const list = await openReviewed(page);
    const spend = row(list, `${LONG} ${stamp}`);

    await expect(spend.locator(".txn-row-desc")).toHaveText(`${LONG} ${stamp}`);
    await expect(spend.locator(".txn-row-amount")).toHaveText("-$84.12");
    const facts = spend.getByTestId("txn-row-facts");
    await expect(facts).toBeVisible();
    await expect(facts.locator('[data-fact="date"]')).toBeVisible();
    await expect(facts.locator('[data-fact="account"]')).toContainText("Chase Checking");
    await expect(facts.locator('[data-fact="category"] .txn-row-value')).toHaveText(category);
    await expect(spend.getByTestId("txn-row-match")).toHaveText("No plan item");
    await expect(spend.getByTestId("txn-row-reviewed-how")).toHaveText("Marked reviewed");
    await expect(spend.getByRole("button", { name: "Return to Needs Review" })).toBeVisible();
  });

  test("a reviewed plan line shows its label, planned amount, account and no match", async ({ page }) => {
    const { stamp, category } = await seed(page);
    const list = await openReviewed(page);
    const gym = row(list, `Gym ${stamp}`);

    await expect(gym).toHaveAttribute("data-kind", "plan");
    await expect(gym.locator(".txn-row-desc .row-category")).toHaveText(category);
    await expect(gym.locator(".txn-row-amount.is-forecast")).toHaveText("-$50.00");
    await expect(gym.locator('[data-fact="account"]')).toBeVisible();
    await expect(gym.getByTestId("txn-row-match")).toHaveText("No match");
    await expect(gym.getByTestId("txn-row-reviewed-how")).toHaveText("Marked reviewed");
  });

  test("an accepted off-amount line is listed with its match, and Return puts it back under Off its plan amount", async ({ page }) => {
    const { stamp } = await seed(page);
    await page.goto(`/days?month=${MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");
    const offRow = page.getByTestId("review-group-off-amount").getByTestId("txn-row").filter({ hasText: `Electric ${stamp}` });
    await offRow.getByTestId("off-amount-accept").click();
    await expect(offRow).toHaveCount(0);

    const list = await openReviewed(page);
    const power = row(list, `Electric ${stamp}`);
    await expect(power.getByTestId("txn-row-match")).toHaveText(new RegExp(`^Matched to .+ · City Power ${stamp} · -\\$148\\.00 · Chase Checking$`));
    await expect(power.getByTestId("txn-row-reviewed-how")).toHaveText("Matched, accepted $38.00 above plan");

    await power.getByRole("button", { name: "Return to Needs Review" }).click();
    await expect(offRow.getByTestId("off-amount-update")).toBeFocused();
    await expect(page.getByTestId("returned-elsewhere")).toHaveCount(0);
  });

  test("the category edits in place by keyboard: Enter opens, Enter saves, focus returns to the pencil", async ({ page }) => {
    const { stamp, other } = await seed(page);
    const list = await openReviewed(page);
    const spend = row(list, `${LONG} ${stamp}`);
    const pencil = spend.getByRole("button", { name: `Change category of ${LONG} ${stamp}` });

    await pencil.focus();
    await page.keyboard.press("Enter");
    const picker = spend.getByTestId("txn-row-picker");
    // The category picker opens on its filter box (#2284); Enter saves the first match.
    const filter = picker.getByTestId("select-search-input").first();
    await expect(filter).toBeFocused();
    await filter.fill(other);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/transaction-rows/") && !r.url().includes("picker")),
      page.keyboard.press("Enter"),
    ]);

    const fresh = row(list, `${LONG} ${stamp}`);
    await expect(fresh.locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
    await expect(fresh.getByTestId("txn-row-picker")).toHaveCount(0);
    await expect(fresh.getByRole("button", { name: `Change category of ${LONG} ${stamp}` })).toBeFocused();
    await expect(list).toHaveAttribute("open", "");
  });

  test("Escape cancels the picker and focus returns to the pencil", async ({ page }) => {
    const { stamp, category } = await seed(page);
    const list = await openReviewed(page);
    const spend = row(list, `${LONG} ${stamp}`);
    const pencil = spend.getByTestId("transaction-category-button");

    await pencil.click();
    await expect(spend.getByTestId("txn-row-picker").getByTestId("select-search-input").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(spend.getByTestId("txn-row-picker")).toHaveCount(0);
    await expect(pencil).toBeFocused();
    await expect(spend.locator('[data-fact="category"] .txn-row-value')).toHaveText(category);
  });

  test("a failed save says so in the picker and keeps the old value", async ({ page }) => {
    const { stamp, category, other } = await seed(page);
    const list = await openReviewed(page);
    const spend = row(list, `${LONG} ${stamp}`);
    await page.route("**/api/transactions/*/category", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, error: { message: "disk full" } }) }),
    );

    await spend.getByTestId("transaction-category-button").click();
    const picker = spend.getByTestId("txn-row-picker");
    await picker.getByLabel("Category", { exact: true }).selectOption(other);
    await picker.getByTestId("txn-row-save").click();

    await expect(picker.getByTestId("txn-row-error")).toHaveText("Couldn't change category: disk full");
    await expect(picker.getByTestId("txn-row-save")).toBeEnabled();
    await expect(spend.locator('[data-fact="category"] .txn-row-value')).toHaveText(category);
  });

  test("at phone width the row stacks with no side scroll, amount and Return on screen", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const { stamp } = await seed(page);
    const list = await openReviewed(page);
    const spend = row(list, `${LONG} ${stamp}`);

    const scrolls = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(scrolls).toBe(false);
    for (const target of [spend.locator(".txn-row-amount"), spend.getByRole("button", { name: "Return to Needs Review" })]) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
    }
    const desc = await spend.locator(".txn-row-desc").boundingBox();
    const facts = await spend.getByTestId("txn-row-facts").boundingBox();
    expect(desc!.y).toBeLessThan(facts!.y);
  });
});
