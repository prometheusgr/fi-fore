import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { CARD_PAYMENT_DAY, cardPaymentIsPastDue, nextPaymentReading } from "./helpers/card-payment";
import { createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1866: a card paid in full each statement gets its close day, and its next payment is that cycle's charges.

async function createAccount(page: Page, name: string, account_type: "cash" | "credit"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId as number;
}

async function payCard(page: Page, checking: string, card: string, date: string, amount: number): Promise<void> {
  const out = await createTransaction(page, { date, account: checking, description: "Card payment", amount: -amount });
  const into = await createTransaction(page, { date, account: card, description: "Payment thank you", amount });
  const paired = await page.request.post("/api/transfers/pair", {
    data: { first_transaction_id: out.id, second_transaction_id: into.id },
  });
  expect(paired.ok()).toBeTruthy();
}

function shortDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// The card page names the year of a cycle date outside this one, as in January for December's charges.
function cycleDate(date: string): string {
  if (date.startsWith(getCurrentMonth().slice(0, 4))) return shortDate(date);
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function monthsBack(count: number): string[] {
  const months = [getPreviousMonth(getCurrentMonth())];
  while (months.length < count) months.unshift(getPreviousMonth(months[0]));
  return months;
}

// Charges either side of the 2nd vary month to month, so only a cut-off on the 2nd matches each payment.
const CHARGES = [
  { "02": 40, "03": 210, "20": 95 },
  { "02": 75, "03": 180, "20": 140 },
  { "02": 20, "03": 260, "20": 75 },
  { "02": 95, "03": 230, "20": 120 },
  { "02": 35, "03": 150, "20": 165 },
];

async function chargeCard(page: Page, card: string, months: string[]): Promise<void> {
  for (const [i, month] of months.entries()) {
    for (const [day, amount] of Object.entries(CHARGES[i])) {
      await createTransaction(page, { date: `${month}-${day}`, account: card, description: "Shopping", amount: -amount });
    }
  }
}

test.describe("Statement close day (#1866)", () => {
  test("Credit view names the close day and the cycle the next payment covers; Days takes that cycle's charges", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const checking = "E2E Statement Checking";
    const card = "E2E Statement Card";
    const carry = "E2E Carry Card";
    await createAccount(page, checking, "cash");
    const cardId = await createAccount(page, card, "credit");
    const carryId = await createAccount(page, carry, "credit");

    const months = monthsBack(5);
    await chargeCard(page, card, months);
    await chargeCard(page, carry, months);
    // Each 25th clears the cycle that closed on the 2nd: the 3rd and 20th of the month before, and the 2nd of this one.
    for (let i = 1; i < months.length; i++) {
      await payCard(page, checking, card, `${months[i]}-${CARD_PAYMENT_DAY}`, CHARGES[i - 1]["03"] + CHARGES[i - 1]["20"] + CHARGES[i]["02"]);
      await payCard(page, checking, carry, `${months[i]}-${CARD_PAYMENT_DAY}`, 300);
    }
    await createTransaction(page, { date: `${months[4]}-27`, account: carry, description: "Fuel", amount: -120 });

    // No card plan, so on the 1st or 2nd, while the cycle is still open, the payment is the same charges.
    const thisMonth = getCurrentMonth();
    const lastMonth = months[4];
    await page.goto(`/api/accounts/${cardId}`);
    await expect(page.getByTestId("account-reading")).toContainText(nextPaymentReading({ amount: "$315.00", from: checking }));
    await expect(page.getByTestId(`card-statement-${cardId}`)).toHaveText(
      `Statement closes around the 2nd; the next payment covers ${cycleDate(`${lastMonth}-03`)} to ${cycleDate(`${thisMonth}-02`)}`,
    );
    await page.goto(`/api/accounts/${carryId}`);
    await expect(page.getByTestId("account-reading")).toContainText("about $120.00");
    await expect(page.getByTestId(`card-statement-${carryId}`)).toHaveText(
      "Statement close day not known yet, so the next payment is estimated from the balance and the card plan",
    );

    await page.goto(`/days?month=${thisMonth}`);
    const late = cardPaymentIsPastDue() ? ` was expected ${shortDate(`${thisMonth}-${CARD_PAYMENT_DAY}`)}, not seen yet` : "";
    // The Cash tile item carries the card link and "(inferred)"; its date and amount sit in their own cells.
    const item = page.getByTestId("cash-tile-item").filter({ has: page.getByTestId(`inferred-card-payment-${cardId}`) });
    await expect(item).toHaveCount(1);
    await expect(page.getByTestId(`inferred-card-payment-${cardId}`)).toHaveText(`Card payment, ${card} (inferred)`);
    await expect(item.locator(".cash-tile-item-date")).toHaveText(`${cardPaymentIsPastDue() ? "past due: " : ""}${shortDate(`${thisMonth}-${CARD_PAYMENT_DAY}`)}`);
    await expect(item.locator(".cash-tile-item-amount")).toHaveText("~-$315.00");
    await expect(item.locator(".cash-tile-item-name")).toHaveAttribute("title", `Card payment, ${card} (inferred) from ${checking}${late}`);
  });
});
