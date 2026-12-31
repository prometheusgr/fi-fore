import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #2338: Needs review grouped by what fi-fore thinks happened, one primary per row, the rest under Other.
const MONTH = getPreviousMonth();

async function seed(page: Page, stamp: number) {
  await seedOnboardedHousehold(page);
  for (const name of ["Checking", "Card"]) {
    await page.request.post("/api/accounts", { data: { name, account_type: "cash" } });
  }
  const streaming = `E2E-Grp-S-${stamp}`;
  const fuel = `E2E-Grp-F-${stamp}`;
  const other = `E2E-Grp-O-${stamp}`;
  for (const category of [streaming, fuel, other]) await createCategory(page, category);

  await createForecast(page, { category: streaming, amount: -22.99, frequency: "once", target_month: MONTH, notes: `Netflix ${stamp}` });
  await createTransaction(page, { date: `${MONTH}-10`, description: `NETFLIX ${stamp}`, amount: -22.99, category: streaming, account: "Card" });

  await createTransaction(page, { date: `${MONTH}-08`, description: `To card ${stamp}`, amount: -277.91, category: "Uncategorized", account: "Checking" });
  await createTransaction(page, { date: `${MONTH}-08`, description: `From bank ${stamp}`, amount: 277.91, category: "Uncategorized", account: "Card" });

  const plan = await createForecast(page, { category: fuel, amount: -60, frequency: "once", target_month: MONTH, notes: `Fuel ${stamp}` });
  const shell = await createTransaction(page, { date: `${MONTH}-06`, description: `SHELL ${stamp}`, amount: -96.12, category: fuel, account: "Card" });
  await createMatch(page, { forecastItemId: plan.id, transactionId: shell.id, forecastMonth: MONTH });

  await createTransaction(page, { date: `${MONTH}-04`, description: `COSTCO ${stamp}`, amount: -412.08, category: other, account: "Card" });

  await page.goto(`/days?month=${MONTH}&tab=review`);
  return { planId: plan.id };
}

const group = (page: Page, key: string) => page.getByTestId(`review-group-${key}`);
const row = (page: Page, key: string, text: string) => group(page, key).getByTestId("txn-row").filter({ hasText: text });

test.describe("Needs review groups (#2338)", () => {
  test("groups rows by what fi-fore thinks happened, each with one primary action", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);

    await expect(page.getByRole("heading", { level: 3 })).toContainText([
      "Match suggested",
      "Looks like a transfer",
      "Off its plan amount",
      "No plan item yet",
    ]);
    const cases: [string, string, string, string][] = [
      ["suggested", `NETFLIX ${stamp}`, "Accept", `Netflix ${stamp}`],
      ["transfer", `To card ${stamp}`, "Mark as transfer", "Card"],
      ["off-amount", `SHELL ${stamp}`, "Update plan", "plan -$60.00$36.12 over"],
      ["no-plan", `COSTCO ${stamp}`, "Find Match", ""],
    ];
    for (const [key, text, primary, why] of cases) {
      const r = row(page, key, text);
      await expect(r.locator(".btn-primary")).toHaveCount(1);
      await expect(r.locator(".btn-primary")).toHaveText(new RegExp(`${primary}$`));
      if (why) await expect(r.locator({ suggested: ".match-cmp", "off-amount": ".off-amount-figures" }[key] ?? ".txn-row-why")).toContainText(why);
    }
    await expect(group(page, "transfer").getByTestId("txn-row")).toHaveCount(1);
    await expect(page.getByTestId("days-tab-review-count")).toHaveText(/^4/);
  });

  test("Other opens from the keyboard, arrows through its items, and Escape closes it back to the button", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);
    const r = row(page, "no-plan", `COSTCO ${stamp}`);
    const other = r.getByRole("button", { name: "Other" });
    const menu = r.getByRole("menu");

    await expect(menu).toBeHidden();
    await other.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await expect(other).toHaveAttribute("aria-expanded", "true");
    await expect(menu.getByRole("menuitem")).toHaveText([/Create plan item/, "Mark as transfer", "Ask about it", "Mark as reviewed"]);
    await expect(menu.getByRole("menuitem", { name: /Create plan item/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Mark as transfer" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(other).toBeFocused();
    await expect(other).toHaveAttribute("aria-expanded", "false");

    await other.click();
    await expect(menu).toBeVisible();
    await page.getByTestId("review-group-no-plan").locator(".review-group-header").click();
    await expect(menu).toBeHidden();
  });

  test("Mark as reviewed from Other clears the row", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);
    const r = row(page, "no-plan", `COSTCO ${stamp}`);
    await r.getByRole("button", { name: "Other" }).click();
    await r.getByRole("menuitem", { name: "Mark as reviewed" }).click();
    await expect(page.getByTestId("txn-row").filter({ hasText: `COSTCO ${stamp}` })).toHaveCount(0);
    await expect(page.getByTestId("undo-notice")).toBeVisible();
  });

  test("Accept links the suggested match and the row leaves Needs review", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);
    await row(page, "suggested", `NETFLIX ${stamp}`).getByRole("button", { name: "Accept" }).click();
    await expect(page.getByTestId("txn-row").filter({ hasText: `NETFLIX ${stamp}` })).toHaveCount(0);
    await expect(page.getByTestId("txn-row").filter({ hasText: `Netflix ${stamp}` })).toHaveCount(0);
  });

  test("Update plan opens the Update plan dialog leading with the charge's amount (#2464)", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);
    await row(page, "off-amount", `SHELL ${stamp}`).getByRole("button", { name: "Update plan" }).click();
    const dialog = page.locator("#forecast-modal");
    await expect(dialog.getByRole("heading", { name: `Update Fuel ${stamp}` })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: /this charge/ })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: /this charge/ })).toHaveAttribute("data-amount", "-96.12");
    await expect(dialog.getByLabel("Category *")).toBeHidden();
    await dialog.getByRole("button", { name: "Update to −$96.12" }).click();
    await expect(page.getByTestId("forecast-created-notice")).toHaveText("Plan item saved.");
    await expect(page.getByTestId("review-group-off-amount")).toHaveCount(0);
  });

  test("Update plan on a monthly line changes it from the charge's month, with Undo (#2464)", async ({ page }) => {
    const stamp = Date.now();
    const { planId } = await seed(page, stamp);
    await page.request.put(`/api/forecast/items/${planId}`, {
      data: { category: `E2E-Grp-F-${stamp}`, amount: -60, frequency: "monthly", target_month: getPreviousMonth(MONTH), forecast_type: "transaction", account_type: "cash", notes: `Fuel ${stamp}` },
    });
    await page.reload();
    await row(page, "off-amount", `SHELL ${stamp}`).getByRole("button", { name: "Update plan" }).click();
    const dialog = page.locator("#forecast-modal");
    await expect(dialog.getByLabel("Starting", { exact: true })).toHaveValue(MONTH);
    await dialog.getByRole("button", { name: /^Update to −\$96\.12 from / }).click();
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`Fuel ${stamp} is -$96.12 from`);
    await expect(page.getByTestId("review-group-off-amount")).toHaveCount(0);
    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "off-amount", `SHELL ${stamp}`)).toBeVisible();
  });

  test("Mark as transfer pairs both legs in one click", async ({ page }) => {
    const stamp = Date.now();
    await seed(page, stamp);
    await row(page, "transfer", `To card ${stamp}`).getByRole("button", { name: "Mark as transfer" }).click();
    await expect(page.getByTestId("review-group-transfer")).toHaveCount(0);
    await page.getByTestId("transfer-items").locator("summary").click();
    await expect(page.getByTestId("transfer-item")).toHaveCount(2);
  });
});
