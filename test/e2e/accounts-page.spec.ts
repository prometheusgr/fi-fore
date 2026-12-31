import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { getCurrentMonth } from "./helpers/test-data";
import { accountRow as rowNamed, accountRowAction as rowAction } from "./helpers/accounts";

// #2469: Accounts opens on net worth, then one compact row per account under Cash, Cards, Loans and Investment.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function createAccount(page: Page, data: Record<string, unknown>): Promise<number> {
  const response = await page.request.post("/api/accounts", { data });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.accountId;
}

async function addTransaction(page: Page, account: string, amount: number, description = "Seed") {
  const response = await page.request.post("/api/transactions", {
    data: { date: `${getCurrentMonth()}-02`, account, description, amount },
  });
  expect(response.ok()).toBeTruthy();
}

async function seed(page: Page) {
  const ids = {
    checking: await createAccount(page, { name: "Everyday Checking", account_type: "cash" }),
    card: await createAccount(page, { name: "Rewards Card", account_type: "credit" }),
    loan: await createAccount(page, { name: "Car Loan", account_type: "loan" }),
    brokerage: await createAccount(page, { name: "Brokerage", account_type: "investment" }),
    empty: await createAccount(page, { name: "Spare Savings", account_type: "cash" }),
  };
  await addTransaction(page, "Everyday Checking", 3000, "PAYROLL");
  await addTransaction(page, "Rewards Card", -250, "GROCER");
  await addTransaction(page, "Car Loan", -9000, "Loan opened");
  await addTransaction(page, "Brokerage", 5000, "Deposit");
  return ids;
}

async function showChip(page: Page, label: RegExp, show: string) {
  await Promise.all([
    page.waitForResponse((r) => r.url().includes(`show=${show}`)),
    page.getByTestId("accounts-show").getByRole("button", { name: label }).click(),
  ]);
}

test.describe("Accounts page (#2469)", () => {
  test.use({ viewport: DESKTOP });

  test("opens on the net worth answer card with its four facts and no tiles, badges or purpose line", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    await expect(page.getByTestId("accounts-own")).toHaveText("$8,000");
    await expect(page.getByTestId("accounts-owe")).toHaveText("$9,250");
    await expect(page.getByTestId("accounts-net-worth")).toHaveText("-$1,250");
    await expect(page.getByTestId("accounts-fact-cash")).toContainText("$3,000");
    await expect(page.getByTestId("accounts-fact-investment")).toContainText("$5,000");
    await expect(page.getByTestId("accounts-fact-cards")).toContainText("$250");
    await expect(page.getByTestId("accounts-fact-loans")).toContainText("$9,000");
    await expect(page.getByTestId("accounts-loan-asset-note")).toHaveCount(0);
    await expect(page.getByTestId("purpose-line")).toHaveCount(0);
    await expect(page.locator(".stats-bar, .badge")).toHaveCount(0);
    await expect(page.getByText("💰")).toHaveCount(0);
  });

  test("groups the loan under Loans, out of Cards, and the sidebar adds a Loans line", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    await expect(page.getByTestId("accounts-group-loans")).toContainText("Car Loan");
    await expect(page.getByTestId("accounts-group-cards")).not.toContainText("Car Loan");
    await expect(page.getByTestId("accounts-group-cards")).toContainText("-$250");
    await expect(page.getByTestId("nav-account-summary")).toContainText("Loans");
  });

  test("Show chips filter with counts that match the rows, and search narrows the list", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    const cash = page.getByTestId("accounts-show-cash");
    await expect(cash.locator(".segment-count")).toHaveText("2");
    await showChip(page, /^Cash/, "cash");
    await expect(page.getByTestId("accounts-show-cash")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("account-row")).toHaveCount(2);
    await expect(rowNamed(page, "Rewards Card")).toHaveCount(0);

    await showChip(page, /^All/, "all");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("q=Rewards")),
      page.getByTestId("accounts-search").fill("Rewards"),
    ]);
    await expect(page.getByTestId("account-row")).toHaveCount(1);
    await expect(page.getByTestId("accounts-show-all").locator(".segment-count")).toHaveText("1");
  });

  test("a statement gap shows its tag with both figures and a Check; a matching row has none", async ({ page }) => {
    const { checking } = await seed(page);
    for (const [day, balance] of [["01", 0], ["03", 2900]] as const) {
      const statement = await page.request.post("/api/statement-balances", {
        data: { account_id: checking, statement_date: `${getCurrentMonth()}-${day}`, balance },
      });
      expect(statement.ok()).toBeTruthy();
    }
    await page.goto("/api/accounts");

    await expect(page.getByTestId(`account-tag-${checking}`)).toContainText("Off by $100.00");
    await expect(page.getByTestId(`account-gap-${checking}`)).toContainText("Statement $2,900.00");
    await expect(page.getByTestId(`account-check-${checking}`)).toBeVisible();
    await expect(page.getByTestId("accounts-show-needs-look").locator(".segment-count")).toHaveText("1");
    await expect(rowNamed(page, "Brokerage").getByRole("button", { name: /^Check/ })).toHaveCount(0);

    await Promise.all([page.waitForURL(`**/api/accounts/${checking}#account-statements`), page.getByTestId(`account-check-${checking}`).click()]);
    await expect(page.getByTestId("account-page")).toBeVisible();
  });

  test("the row menu offers Statements, Edit, Import older history, Close and Delete; Delete is off with its reason", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    const row = rowNamed(page, "Everyday Checking");
    await row.getByRole("button", { name: "Other actions for Everyday Checking" }).click();
    for (const name of ["Statements", "Edit", "Import older history", "Close"]) {
      await expect(row.getByRole("menuitem", { name, exact: true })).toBeVisible();
    }
    await expect(row.getByRole("menuitem", { name: /Delete/ })).toHaveAttribute("aria-disabled", "true");
    await expect(row.getByRole("menuitem", { name: /Delete/ })).toContainText("Close it instead.");
  });

  test("Delete asks by name in a dialog, then removes only that account", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    await rowAction(page, "Spare Savings", "Delete");
    const dialog = page.getByTestId("delete-account-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("delete-account-name")).toHaveText("Spare Savings");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/accounts") && r.request().method() === "GET"),
      dialog.getByTestId("delete-account-submit").click(),
    ]);

    await expect(rowNamed(page, "Spare Savings")).toHaveCount(0);
    await expect(rowNamed(page, "Everyday Checking")).toBeVisible();
  });

  test("Close folds the account into the Closed group, where Reopen brings it back", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");

    await rowAction(page, "Spare Savings", "Close");
    await page.getByTestId("close-account-submit").click();

    const closed = page.getByTestId("accounts-section-closed");
    await expect(closed).toContainText("Closed 1");
    await closed.locator("summary").click();
    await expect(rowNamed(page, "Spare Savings")).toContainText(/Closed [A-Z][a-z]{2} \d+/);
    await expect(page.getByTestId("accounts-group-cash")).not.toContainText("Spare Savings");

    await rowNamed(page, "Spare Savings").getByRole("button", { name: "Reopen" }).click();
    await expect(page.getByTestId("accounts-group-cash")).toContainText("Spare Savings");
  });
});

test.describe("Accounts page on a phone (#2469, #2447)", () => {
  test.use({ viewport: PHONE });

  test("fits 390px with no sideways scroll, each row folded to three lines", async ({ page }) => {
    await seed(page);
    await page.goto("/api/accounts");
    await expect(page.getByTestId("accounts-answer")).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const row = rowNamed(page, "Everyday Checking");
    const name = await row.locator(".account-row-name").boundingBox();
    const facts = await row.locator(".account-row-facts").boundingBox();
    expect(name && facts && facts.y).toBeGreaterThan(name!.y);
    const more = await row.getByRole("button", { name: "Other actions for Everyday Checking" }).boundingBox();
    expect(more!.height).toBeGreaterThanOrEqual(44);
  });
});
