import { test, expect } from "./fixtures";
import { accountRow } from "./helpers/accounts";
import { createTransaction, seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #1026: Setup › Open sample household switches to a demo database and back.

test.describe("Sample household from Setup (#1026)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, {
      date: "2026-01-05",
      account: "My Real Checking",
      description: "REAL-HOUSEHOLD-ROW",
      amount: -12,
    });
  });

  test("open sample → check-in and ratio → back to my data, real household unchanged", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();

    await expect(page).toHaveURL(/\/days\?tab=ratio$/);
    await expect(page.getByTestId("days-tab-review-count")).not.toHaveText(/^0/);

    await page.goto("/home");
    await expect(page.getByTestId("home-ratio-spent")).toBeVisible();
    await expect(page.getByText("Everyday Checking").first()).toBeAttached();

    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Back to my data" }).click();
    await expect(page).toHaveURL(/\/days$/);

    const transactions = await (await page.request.get("/api/transactions")).text();
    expect(transactions).toContain("REAL-HOUSEHOLD-ROW");
    expect(transactions).not.toContain("Payroll Deposit");

    await page.goto("/api/setup");
    await expect(page.getByRole("button", { name: "Open sample household" })).toBeVisible();
  });

  test("the sample's Cash Status shows the trust states and stays labelled as a sample (#1994)", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);
    await withHtmxSwap(page, () => page.getByTestId("days-tab-cash").click());

    const section = page.getByTestId("cash-status-section");
    await expect(section.getByTestId("cash-stale")).toContainText("Rainy Day Savings");
    await expect(section.getByTestId("cash-gap")).toContainText("Everyday Checking");
    await expect(section.getByTestId("pending-spend")).toBeVisible();
    await expect(page.getByText("Sample household", { exact: false }).first()).toBeVisible();
  });

  test("the sample's Accounts page shows no Off by on a quiet household (#2315)", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);

    await page.goto("/api/accounts");
    await expect(accountRow(page, "Everyday Checking")).toBeVisible();
    await expect(page.locator('[data-testid^="account-tag-"]').filter({ hasText: /statement/ }).first()).toHaveText(/^Matches the [A-Z][a-z]{2} \d{1,2}(, \d{4})? statement$/);
    await expect(page.getByText(/Off by/)).toHaveCount(0);
  });

  test("reset sample restores it after an edit", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);

    const added = await createTransaction(page, {
      date: "2026-01-06",
      account: "Everyday Checking",
      description: "EDIT-TO-THE-SAMPLE",
      amount: -5,
    });
    expect(added.id).toBeGreaterThan(0);

    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Reset sample" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);

    const transactions = await (await page.request.get("/api/transactions")).text();
    expect(transactions).toContain("Payroll Deposit");
    expect(transactions).not.toContain("EDIT-TO-THE-SAMPLE");

    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Back to my data" }).click();
  });

  test("no prompt in the sample leads to the No bank connected dead end (#2313)", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);
    await withHtmxSwap(page, () => page.getByTestId("days-tab-cash").click());

    const dayLinks = page.getByTestId("cash-status-section").getByTestId("cash-stale-action");
    await expect(dayLinks).toHaveText("Import");
    await expect(page.getByRole("link", { name: "Sync now" })).toHaveCount(0);

    await page.goto("/home");
    const action = page.getByTestId("home-needs-you").getByTestId("home-needs-you-row").filter({ hasText: "Rainy Day Savings" }).getByTestId("home-needs-you-action");
    await expect(action).toHaveText("Import CSV");
    await action.click();
    await expect(page).toHaveURL(/\/api\/import/);
    await expect(page.getByText("No bank connected")).toHaveCount(0);
  });

  test("a sample transaction reads the same bucket on Days and Transactions (#2312)", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByRole("button", { name: "Open sample household" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);

    // The sample's own "Hair Studio" charge only sits in Needs review for a week after its day of the month (#2392),
    // so add a charge dated today: unmatched and unreviewed on every day of the month.
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const description = "Bucket Check Studio";
    await createTransaction(page, { date, account: "Rewards Card", description, amount: -40, category: "Hobbies" });

    await page.goto("/days?tab=review");
    const daysRow = page.getByTestId("txn-row").filter({ hasText: description }).first();
    await expect(daysRow.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Wants");

    await page.goto("/api/transactions");
    const row = page.getByTestId("txn-row").filter({ hasText: description }).first();
    await expect(row.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Wants");
  });

  for (const [name, viewport] of [
    ["1280x720", { width: 1280, height: 720 }],
    ["390x844", { width: 390, height: 844 }],
  ] as const) {
    test(`the sample opens on the Ratio tab with the ratio card in view at ${name} (#2169)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/api/setup");
      await page.getByRole("button", { name: "Open sample household" }).click();
      await expect(page).toHaveURL(/\/days\?tab=ratio$/);
      await expect(page.getByTestId("days-ratio-card")).toBeInViewport();
    });
  }
});
