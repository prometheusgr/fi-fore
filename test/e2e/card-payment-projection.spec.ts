import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createForecast,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1865: Days takes each card payment from cash on its inferred day.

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

test.describe("Inferred card payment in the cash projection (#1865)", () => {
  test("Days and Months › Cash show the card payment on its inferred day, from its source account", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const checking = "E2E Projection Checking";
    const card = "E2E Projection Card";
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");

    const thisMonth = getCurrentMonth();
    let month = thisMonth;
    for (let i = 0; i < 3; i++) {
      month = getPreviousMonth(month);
      await payCard(page, checking, card, `${month}-25`);
    }
    await createTransaction(page, { date: `${getPreviousMonth(thisMonth)}-27`, account: card, description: "Groceries", amount: -120 });
    await createTransaction(page, { date: `${thisMonth}-01`, account: card, description: "Fuel", amount: -80 });
    await createForecast(page, { category: "Rent", amount: -1000, frequency: "monthly", account_type: "cash" });

    await page.goto(`/days?month=${thisMonth}&tab=cash`);
    const item = page.getByTestId("cash-tile-item").filter({ has: page.getByTestId(`inferred-card-payment-${cardId}`) });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(`Card payment, ${card} (inferred)`);
    await expect(item).toContainText("~-$200.00");
    await expect(item.getByRole("link", { name: card })).toHaveAttribute("href", `/api/accounts/${cardId}`);
    await expect(page.getByTestId("inferred-card-payments")).toHaveCount(0);
    await expect(page.getByTestId("remaining-expense-card")).toContainText("-$1,200.00");
  });

  test("a payment whose day has passed without one says it was expected and is not seen yet (#1909)", async ({ page }) => {
    test.skip(new Date().getDate() === 1, "this month's payment day is today, not past");
    await seedOnboardedHousehold(page);
    const checking = "E2E Overdue Checking";
    const card = "E2E Overdue Card";
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");

    const thisMonth = getCurrentMonth();
    let month = thisMonth;
    for (let i = 0; i < 3; i++) {
      month = getPreviousMonth(month);
      await payCard(page, checking, card, `${month}-01`);
    }
    await createTransaction(page, { date: `${thisMonth}-01`, account: card, description: "Fuel", amount: -80 });

    await page.goto(`/days?month=${thisMonth}&tab=cash`);
    const item = page.getByTestId("cash-tile-item").filter({ has: page.getByTestId(`inferred-card-payment-${cardId}`) });
    await expect(item).toHaveAttribute("data-overdue", "true");
    await expect(item).toContainText(`Card payment, ${card} (inferred)`);
    await expect(item.getByTestId(`inferred-card-payment-${cardId}`)).toHaveAttribute("title", /was expected .*, not seen yet/);
    await expect(item).toContainText("past due");
  });
});
