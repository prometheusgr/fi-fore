import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseImportFile, csvFile, swapStep } from "./helpers/import";

// #2474: a file that names its accounts gets the Accounts step with a suggestion picked for each.
const CHECKING = "Everyday Checking - Ending in 4444";
const VISA = "Rewards Visa - Ending in 9999";
const SAVINGS = "Old Credit Union Savings";

// Another month of the same export has the same accounts and rows not imported yet.
function empowerFile(day = "05") {
  return csvFile(
    [
      "Date,Account,Description,Category,Tags,Amount",
      `2026-11-${day},"${CHECKING}","Payroll Deposit ${day}","Paychecks",,2400.00`,
      `2026-11-${day},"${VISA}","Neighborhood Grocer ${day}","Groceries",,-97.42`,
      `2026-11-${day},"${SAVINGS}","Interest Paid ${day}","Interest",,1.12`,
    ],
    "empower-transactions.csv",
  );
}

async function addAccount(page: Page, name: string, type: string): Promise<number> {
  const res = await page.request.post("/api/accounts", { form: { name, account_type: type } });
  expect(res.ok()).toBe(true);
  return (await res.json()).data.accountId;
}

async function seedHousehold(page: Page): Promise<void> {
  await page.request.get("/onboarding/skip", { maxRedirects: 0 });
  await addAccount(page, "Everyday Checking", "cash");
  await addAccount(page, "Rewards Card", "credit");
  const closed = await addAccount(page, "Old Store Card", "credit");
  const res = await page.request.post(`/api/accounts/${closed}/close`, { data: { closed_on: "2025-03-01", acknowledge_balance: true } });
  expect(res.ok()).toBe(true);
}

function matchRow(page: Page, value: string) {
  return page.locator(".import-match-row").filter({ has: page.locator(".import-match-value", { hasText: value }) });
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Accounts step suggestions at ${viewport.width}`, () => {
    test.use({ viewport });

    test("an Empower export's accounts come matched, a new one is added on Import, and next time the step is skipped", async ({ page }) => {
      await seedHousehold(page);
      await page.goto("/api/import");
      await chooseImportFile(page, empowerFile());
      await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "accounts");
      await expect(page.getByTestId("import-step-accounts")).toContainText("fi-fore matched 2 of 3");

      const checking = matchRow(page, CHECKING);
      await expect(checking.locator("select option:checked")).toHaveText("Everyday Checking");
      await expect(checking.getByTestId("account-match-reason")).toHaveText("Same name");
      const visa = matchRow(page, VISA);
      await expect(visa.locator("select option:checked")).toHaveText("Rewards Card");
      await expect(visa.getByTestId("account-match-reason")).toHaveText("Your one credit card");
      const savings = matchRow(page, SAVINGS);
      await expect(savings.locator("select option:checked")).toHaveText(`New cash account “${SAVINGS}”`);
      await expect(savings.getByTestId("account-match-reason")).toHaveText("No match");

      const options = await checking.locator("select option").allTextContents();
      expect(options.indexOf("Everyday Checking")).toBeLessThan(options.indexOf(`New cash account “${CHECKING}”`));
      expect(options).toContain("Old Store Card (closed)");
      await expect(page.getByTestId("remember-matches")).toBeChecked();
      if (viewport.width < 768) await expect(page.getByTestId("import-steps-short")).toHaveText("2 of 4 · Accounts");
      await expectNoSidewaysScroll(page);

      await swapStep(page, () => page.getByTestId("account-match-next").click());
      await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "rows");
      await expect(page.getByTestId("import-rows-new")).toContainText(SAVINGS);
      const beforeImport = await (await page.request.get("/api/accounts")).text();
      expect(beforeImport).not.toContain(SAVINGS);

      await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
      await expect(page.getByTestId("import-result-notice")).toContainText("3 added across 3 accounts");
      expect(await (await page.request.get("/api/accounts")).text()).toContain(SAVINGS);

      await page.goto("/api/import");
      await chooseImportFile(page, empowerFile("12"));
      await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "rows");
      await expect(page.locator('[data-step="accounts"].is-done')).toHaveCount(1);
      await expect(page.getByTestId("import-check-heading")).toContainText("3 new");
    });
  });
}

test("Change on Rows reopens the remembered matches, and Forget asks again (#2474)", async ({ page }) => {
  await seedHousehold(page);
  await page.goto("/api/import");
  await chooseImportFile(page, empowerFile());
  await swapStep(page, () => page.getByTestId("account-match-next").click());
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());

  await page.goto("/api/import");
  await chooseImportFile(page, empowerFile("12"));
  await swapStep(page, () => page.getByTestId("change-account").click());
  await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "accounts");
  await expect(matchRow(page, VISA).getByTestId("account-match-reason")).toHaveText("Remembered");

  await swapStep(page, () => page.getByTestId("forget-matches").click());
  await expect(page.getByTestId("forget-matches")).toHaveCount(0);
  await expect(matchRow(page, VISA).getByTestId("account-match-reason")).toHaveText("Your one credit card");
  await expect(matchRow(page, SAVINGS).getByTestId("account-match-reason")).toHaveText("Same name");
});

test("unticked, Remember keeps nothing, so the next file asks again (#2474)", async ({ page }) => {
  await seedHousehold(page);
  await page.goto("/api/import");
  await chooseImportFile(page, empowerFile());
  await page.getByTestId("remember-matches").uncheck();
  await swapStep(page, () => page.getByTestId("account-match-next").click());
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
  await expect(page.getByTestId("import-result-notice")).toBeVisible();

  await page.goto("/api/import");
  await chooseImportFile(page, csvFile(["Date,Account,Description,Amount", `2026-12-09,"${VISA}","Fuel Stop",-39.85`, `2026-12-09,"${CHECKING}","Coffee",-3.00`], "empower-2.csv"));
  await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "accounts");
});
