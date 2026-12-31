import type { Page } from "@playwright/test";
import { monthLabel, planRow } from "./helpers/planItems";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { CARD_PAYMENT_DAY, nextPaymentReading } from "./helpers/card-payment";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #2431: each piece leaving Month is reachable at its new home, and its old link lands there.

async function createAccount(page: Page, name: string, account_type: "cash" | "credit"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId as number;
}

async function payCard(page: Page, checking: string, card: string, date: string): Promise<void> {
  const out = await createTransaction(page, { date, account: checking, description: "Card payment", amount: -300 });
  const into = await createTransaction(page, { date, account: card, description: "Payment thank you", amount: 300 });
  const paired = await page.request.post("/api/transfers/pair", {
    data: { first_transaction_id: out.id, second_transaction_id: into.id },
  });
  expect(paired.ok()).toBeTruthy();
}

function mapToNeeds(workerDbPath: string, category: string): void {
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare(
      "INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT c.id, r.id FROM categories c, rule_categories r WHERE c.name = ? AND r.name = 'Needs'",
    ).run(category);
  } finally {
    db.close();
  }
}

test.describe("Month's moved pieces in their new homes (#2431)", () => {
  const month = getCurrentMonth();

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("Plan items: this month's plan items and their totals are on Days › Categories; editing is on Plan items", async ({ page }) => {
    const category = `E2E-Rehome-Charges-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -75, frequency: "monthly", account_type: "cash", notes: "Gym" });

    await page.goto(`/days?month=${month}&tab=categories`);
    const row = page.getByTestId("category-row").filter({ hasText: category });
    await expect(row.getByTestId("category-plan")).toContainText("$75.00");
    await expect(page.getByTestId("category-view").locator("tfoot")).toBeVisible();

    await page.goto(`/api/forecasts?applies=${month}`);
    await expect(planRow(page, category)).toHaveCount(1);
    await expect(page.getByTestId("period-row")).toContainText(monthLabel(month));
  });

  test("Monthly Detail: the old link opens Transactions for the month and category", async ({ page }) => {
    const category = `E2E-Rehome-Detail-${Date.now()}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${month}-02`, description: `Detail ${category}`, amount: -12, category });
    await createTransaction(page, { date: `${getPreviousMonth()}-02`, description: `Earlier ${category}`, amount: -13, category });

    await page.goto(`/api/monthly-detail?month=${month}&category=${encodeURIComponent(category)}`);

    await expect(page).toHaveURL(/\/api\/transactions\?dateFrom=.*&category=/);
    await expect(page.getByText(`Detail ${category}`)).toBeVisible();
    await expect(page.getByText(`Earlier ${category}`)).toHaveCount(0);
  });

  test("Credit View is the card's page: reachable from the card on Accounts, the old link lands there (#2471)", async ({ page }) => {
    const checking = "E2E Rehome Checking";
    const card = "E2E Rehome Card";
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");
    let paid = month;
    for (let i = 0; i < 3; i++) {
      paid = getPreviousMonth(paid);
      await payCard(page, checking, card, `${paid}-${CARD_PAYMENT_DAY}`);
    }
    await createTransaction(page, { date: `${month}-01`, account: card, description: "Fuel", amount: -80 });

    await page.goto("/api/accounts");
    await Promise.all([page.waitForURL(`**/api/accounts/${cardId}`), page.getByRole("link", { name: card }).click()]);
    await expect(page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-setup")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("account-reading")).toContainText(nextPaymentReading({ from: checking }));
    await expect(page.getByTestId("account-card")).toBeVisible();

    await page.goto(`/api/credit-spending?card=${cardId}`);
    await expect(page).toHaveURL(new RegExp(`/api/accounts/${cardId}$`));
  });

  test("Room to spend and category notes: on Days › Ratio", async ({ page, workerDbPath }) => {
    const category = `E2E-Rehome-Room-${Date.now()}`;
    await createCategory(page, category);
    mapToNeeds(workerDbPath, category);
    await createTransaction(page, { date: `${month}-01`, description: "Pay", amount: 4000, category: "Income" });
    await createTransaction(page, { date: `${month}-02`, description: "Rent", amount: -1500, category });
    const saved = await page.request.put(`/api/reconciliation/data/${month}/category-notes`, {
      data: { category, notes: "Rent went up this month" },
    });
    expect(saved.ok()).toBeTruthy();

    await page.goto(`/days?month=${month}&tab=ratio`);

    const room = page.getByTestId("days-room");
    await expect(room.getByTestId("room-to-spend").getByRole("row", { name: /Needs/ })).toContainText("$1,500.00");
    const notes = page.getByTestId("days-category-notes");
    await expect(notes.getByTestId("category-note")).toContainText("Rent went up this month");
    await Promise.all([
      page.waitForURL(/tab=categories/),
      notes.getByRole("link", { name: "Edit in Categories ›" }).click(),
    ]);
    await expect(page.getByTestId("category-view")).toBeVisible();
  });
});
