import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, createMatch, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { accountRow } from "./helpers/accounts";

// #2472: a loan's page says what's owed after the payment since its statement, and its payoff by year.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

function localDate(offsetDays = 0): string {
  const day = new Date();
  day.setDate(day.getDate() + offsetDays);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

// A $10,000 loan at 12% stated yesterday, its $500 payment matched today: $100 interest, $400 off.
async function seedLoan(page: Page, name: string): Promise<number> {
  const checking = await page.request.post("/api/accounts", { data: { name: `${name} Checking`, account_type: "cash" } });
  expect(checking.ok()).toBeTruthy();
  const payment = await createForecast(page, { category: "E2E-LOANS", notes: `${name} payment`, amount: -500, frequency: "monthly", target_month: getCurrentMonth() });
  const loan = await page.request.post("/api/accounts", { data: { name, account_type: "loan", annual_rate: "12", payment_forecast_id: String(payment.id) } });
  expect(loan.ok()).toBeTruthy();
  const id = (await loan.json()).data.accountId;
  const statement = await page.request.post("/api/statement-balances", { data: { account_id: id, statement_date: localDate(-1), balance: -10000 } });
  expect(statement.ok()).toBeTruthy();
  const paid = await createTransaction(page, { date: localDate(), account: `${name} Checking`, description: `${name} payment`, amount: -500, category: "E2E-LOANS" });
  await createMatch(page, { forecastItemId: payment.id, transactionId: paid.id });
  return id;
}

async function openPage(page: Page, id: number) {
  await page.goto(`/api/accounts/${id}`);
  await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
}

test.describe("A loan's page (#2472)", () => {
  test.use({ viewport: DESKTOP });

  test("reads what is owed after the payment, and the row on Accounts says the same", async ({ page }) => {
    const id = await seedLoan(page, "E2E Car Loan");

    await page.goto("/api/accounts");
    await expect(accountRow(page, "E2E Car Loan")).toContainText(/statement · about \$9,600 after /);

    await openPage(page, id);
    const reading = page.getByTestId("account-reading");
    await expect(reading).toContainText("You owe about $9,600 after the ");
    await expect(reading).toContainText("payment of $500 ($100 interest, $400 off the loan). The ");
    await expect(reading).toContainText("statement said $10,000.00.");
  });

  test("draws the payoff by year and edits the rate and payment in place", async ({ page }) => {
    const id = await seedLoan(page, "E2E Van Loan");
    await openPage(page, id);

    const loan = page.getByRole("region", { name: "Payoff" });
    await expect(loan.getByTestId("account-payoff")).toHaveText(/^At 12% and \$500 a month it's paid off around [A-Z][a-z]{2} \d{4}\.$/);
    await expect(loan.getByRole("img", { name: /^Owed at each year end: \d{4} \$10,000, / })).toBeVisible();

    await loan.getByRole("button", { name: "Change rate or payment" }).click();
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.getByLabel("Interest rate (% a year)")).toBeFocused();
    await page.getByLabel("Interest rate (% a year)").fill("0");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`) && r.request().method() === "GET"), page.locator("#saveButton").click()]);

    await expect(page.getByTestId("account-payoff")).toHaveText(/^At 0% and \$500 a month it's paid off around /);
    await expect(page.getByTestId("account-reading")).toContainText("You owe about $9,500 after the ");
    await expect(page.getByTestId("account-reading")).toContainText("($0 interest, $500 off the loan)");
  });

  test("asks for the missing terms with its primary button", async ({ page }) => {
    const response = await page.request.post("/api/accounts", { data: { name: "E2E Bare Loan", account_type: "loan", annual_rate: "", payment_forecast_id: "" } });
    const id = (await response.json()).data.accountId;
    await openPage(page, id);

    await expect(page.getByTestId("account-payoff")).toHaveText("Add its rate and payment for a payoff date.");
    await expect(page.getByTestId("account-payoff-chart")).toHaveCount(0);
    await page.getByRole("button", { name: "Add rate and payment" }).click();
    await expect(page.getByTestId("loan-fields")).toBeVisible();
    await expect(page.getByLabel("Interest rate (% a year)")).toBeFocused();
  });
});

test.describe("A loan's page on a phone (#2472)", () => {
  test.use({ viewport: PHONE });

  test("fits 390 px without sideways scroll, its buttons 44 px tall", async ({ page }) => {
    const id = await seedLoan(page, "E2E Phone Loan");
    await openPage(page, id);

    await expect(page.getByTestId("account-payoff-chart")).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(PHONE.width);
    expect((await page.getByTestId("loan-terms-edit").boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });
});
