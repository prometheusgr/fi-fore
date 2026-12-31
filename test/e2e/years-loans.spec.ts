import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #1892: a loan the household marks in Accounts falls on Years by its planned payment; cards are held.

function monthLabel(month: string, monthsAhead: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(year, number - 1 + monthsAhead, 1).toLocaleDateString("en-US", { year: "numeric", month: "short" });
}

async function createLoanInAccounts(page: Page, name: string, rate: string, payment: string): Promise<void> {
  await page.goto("/api/accounts");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Add manually" }).click();
  await expect(page.locator("#accountModal")).toHaveClass(/active/);
  await page.getByLabel("Account Name").fill(name);
  const loanFields = page.getByTestId("loan-fields");
  await expect(loanFields).toBeHidden();
  await page.getByLabel("Loan", { exact: true }).check();
  await expect(loanFields).toBeVisible();
  await page.getByLabel("Interest rate (% a year)").fill(rate);
  await page.getByLabel("Planned payment").selectOption({ label: payment });
  await withHtmxSwap(page, () => page.locator("#saveButton").click());
}

test.describe("Years: loans and cards (#1892)", () => {
  test("a loan picked in Accounts pays down on Years, with the card assumption stated", async ({ page }) => {
    const month = getCurrentMonth();
    await seedOnboardedHousehold(page);
    await createForecast(page, { category: "E2E-SALARY", amount: 5000, frequency: "monthly", target_month: month });
    await createForecast(page, { category: "E2E-LOANS", notes: "Car payment", amount: -500, frequency: "monthly", target_month: month });

    await createLoanInAccounts(page, "E2E Car Loan", "0", "Car payment · $500.00 monthly");
    await expect(page.getByTestId("accounts-group-loans")).toContainText("E2E Car Loan");
    await createTransaction(page, { date: `${month}-01`, account: "E2E Car Loan", description: "Opening", amount: -12000, category: "E2E-LOANS" });

    await page.goto("/years");
    await expect(page.getByTestId("years-card-assumption")).toHaveText(/^Cards: paid in full each month; balance held at \$[\d,]+\.$/);
    await expect(page.getByTestId("years-loan")).toHaveText(
      `E2E Car Loan: $12,000 owed, paid by Car payment at $500 a month and 0% a year; paid off by ${monthLabel(month, 24)}.`,
    );
  });

  test("a loan with no rate is held, and the line says what is missing with a way to its payoff on its account page (#2470, #2472)", async ({ page }) => {
    const month = getCurrentMonth();
    await seedOnboardedHousehold(page);
    await createForecast(page, { category: "E2E-SALARY", amount: 5000, frequency: "monthly", target_month: month });
    await createLoanInAccounts(page, "E2E Mortgage", "", "None yet");
    await createTransaction(page, { date: `${month}-01`, account: "E2E Mortgage", description: "Opening", amount: -200000 });

    await page.goto("/years");
    const line = page.getByTestId("years-loan");
    await expect(line).toHaveText("E2E Mortgage: held at $200,000 owed. Add its interest rate and planned payment on its account page to project it.");

    await withHtmxSwap(page, () => line.getByRole("link", { name: "its account page" }).click());
    await expect(page.getByRole("heading", { level: 1, name: "E2E Mortgage" })).toBeVisible();
    await expect(page).toHaveURL(/\/api\/accounts\/\d+#account-loan$/);
    await expect(page.locator("#account-loan")).toBeInViewport();
    await page.getByRole("button", { name: "Add rate and payment" }).click();
    await expect(page.getByLabel("Loan", { exact: true })).toBeChecked();
    await expect(page.getByTestId("loan-fields")).toBeVisible();
    await page.getByLabel("Credit", { exact: true }).check();
    await expect(page.getByTestId("loan-fields")).toBeHidden();
  });
});
