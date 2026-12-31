import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth, getPreviousMonth } from "./helpers/test-data";

// #1864: a card's page says when and from where it is usually paid; #1877: every N days, or no steady day; #2471: Credit View is the card's page.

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

function localDate(daysFromToday: number): Date {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + daysFromToday);
  return date;
}

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

test.describe("Inferred card payment day (#1864)", () => {
  test("the card's page shows the usual day and source account, and the Accounts card row links there", async ({ page }) => {
    const stamp = Date.now();
    const checking = `E2E Pay Checking ${stamp}`;
    const card = `E2E Pattern Card ${stamp}`;
    const fresh = `E2E New Card ${stamp}`;
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");
    const freshId = await createAccount(page, fresh, "credit");

    let month = getCurrentMonth();
    for (let i = 0; i < 3; i++) {
      month = getPreviousMonth(month);
      await payCard(page, checking, card, `${month}-25`);
    }
    const expected = `Usually paid on the 25th from ${checking} (from 3 payments)`;

    await page.goto("/api/accounts");
    await expect(page.getByTestId(`card-payment-pattern-${cardId}`)).toHaveCount(0);
    await Promise.all([page.waitForURL(`**/api/accounts/${cardId}`), page.getByRole("link", { name: card }).click()]);
    await expect(page.getByTestId(`card-payment-pattern-${cardId}`)).toHaveText(expected);
    await page.goto(`/api/accounts/${freshId}`);
    await expect(page.getByTestId(`card-payment-pattern-${freshId}`)).toHaveText("Not enough payment history yet");
  });

  test("an every-14-days card names its interval and next payment, a scattered card says it has no steady day (#1877)", async ({ page }) => {
    const stamp = Date.now();
    const checking = `E2E Habit Checking ${stamp}`;
    const biweekly = `E2E Biweekly Card ${stamp}`;
    const scattered = `E2E Scatter Card ${stamp}`;
    await createAccount(page, checking, "cash");
    const biweeklyId = await createAccount(page, biweekly, "credit");
    const scatteredId = await createAccount(page, scattered, "credit");

    for (let back = 8; back >= 0; back--) await payCard(page, checking, biweekly, isoDate(localDate(-3 - back * 14)));
    let month = getCurrentMonth();
    for (let i = 0; i < 4; i++) {
      month = getPreviousMonth(month);
      for (const day of ["03", "14", "28"]) await payCard(page, checking, scattered, `${month}-${day}`);
    }
    const next = localDate(11).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const everyFourteen = `Usually paid every 14 days from ${checking}, next around ${next} (from 9 payments)`;
    const noSteadyDay = "No steady payment day (from 12 payments)";

    await page.goto(`/api/accounts/${biweeklyId}`);
    await expect(page.getByTestId(`card-payment-pattern-${biweeklyId}`)).toHaveText(everyFourteen);
    await page.goto(`/api/accounts/${scatteredId}`);
    await expect(page.getByTestId(`card-payment-pattern-${scatteredId}`)).toHaveText(noSteadyDay);
  });

  test("a card whose payments stopped three intervals ago says when it was last paid (#1920)", async ({ page }) => {
    const stamp = Date.now();
    const checking = `E2E Stale Checking ${stamp}`;
    const card = `E2E Stale Card ${stamp}`;
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");

    for (let back = 8; back >= 0; back--) await payCard(page, checking, card, isoDate(localDate(-45 - back * 14)));
    const last = localDate(-45).toLocaleDateString("en-US", { month: "short", day: "numeric" });

    await page.goto(`/api/accounts/${cardId}`);
    await expect(page.getByTestId(`card-payment-pattern-${cardId}`)).toHaveText(`No payment since ${last}`);
  });
});
