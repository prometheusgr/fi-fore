import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getPreviousMonth } from "./helpers/test-data";

// #2356: a plan item row under "Plan items not seen yet" has one primary and the Other menu, like a transaction row.

const MONTH = getPreviousMonth();

async function seed(page: Page) {
  const stamp = Date.now();
  const category = `E2E-2356-${stamp}`;
  await createCategory(page, category);
  // A household with no accounts is sent to onboarding.
  await createTransaction(page, { date: `${MONTH}-03`, description: `Unrelated ${stamp}`, amount: -7 });
  await createForecast(page, { category, amount: -80, frequency: "monthly", target_month: MONTH, notes: `Plan ${stamp}` });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  return page
    .getByTestId("review-group-plan-items")
    .getByTestId("txn-row")
    .filter({ hasText: `Plan ${stamp}` });
}

test.describe("Needs review plan item rows: one primary and Other (#2356)", () => {
  test("Find Match leads; Other holds Delay, Cancel and Mark as reviewed, words only", async ({ page }) => {
    const row = await seed(page);

    await expect(row.getByRole("button", { name: "Find Match" })).toBeVisible();
    await expect(row.locator(".btn-primary")).toHaveCount(1);
    await expect(row.locator("details")).toHaveCount(0);
    await row.getByTestId("row-other").click();
    await expect(row.getByRole("menuitem")).toHaveText(["Delay", "Cancel", "Mark as reviewed"]);
    expect(await row.innerText()).not.toMatch(/[⏰🚫]/u);
  });

  test("keyboard: Enter opens on Delay, arrows move, Enter opens the form, its Cancel returns focus to Other", async ({ page }) => {
    const row = await seed(page);
    const other = row.getByTestId("row-other");

    await page.waitForFunction("window.OverflowMenu && window.OverflowMenu.documentBound === true");
    await other.focus();
    await expect(other).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(other).toHaveAttribute("aria-expanded", "true");
    await expect(row.getByRole("menuitem", { name: "Delay" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(row.getByRole("menuitem", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");

    const form = row.locator(".delay-edit");
    await expect(form).toBeVisible();
    await expect(row.locator(".delay-month-input")).toBeFocused();
    await form.getByRole("button", { name: /Cancel/ }).click();
    await expect(form).toBeHidden();
    await expect(other).toBeFocused();
  });

  test("Delay from the menu moves the plan item to the chosen month", async ({ page }) => {
    const row = await seed(page);
    const target = new Date(`${MONTH}-01T12:00:00`);
    target.setMonth(target.getMonth() + 2);
    const toMonth = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`;

    await row.getByTestId("row-other").click();
    await row.getByRole("menuitem", { name: "Delay" }).click();
    await row.locator(".delay-month-input").fill(toMonth);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/delay") && r.request().method() === "POST"),
      row.getByRole("button", { name: /✓ Delay/ }).click(),
    ]);
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toMatchObject({ fromMonth: MONTH, toMonth });
  });

  test("Cancel from the menu opens its form; backing out returns focus to Other, confirming cancels it", async ({ page }) => {
    const row = await seed(page);
    const other = row.getByTestId("row-other");

    await other.click();
    await row.getByRole("menuitem", { name: "Cancel" }).click();
    const form = row.locator(".cancel-edit");
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(form).toBeHidden();
    await expect(other).toBeFocused();

    page.once("dialog", (dialog) => dialog.accept());
    await other.click();
    await row.getByRole("menuitem", { name: "Cancel" }).click();
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/cancel") && r.request().method() === "POST"),
      form.getByRole("button", { name: /Confirm Cancel/ }).click(),
    ]);
    expect(response.ok()).toBeTruthy();
  });

  test("Mark as reviewed from the menu takes the row off the list", async ({ page }) => {
    const row = await seed(page);

    await row.getByTestId("row-other").click();
    await row.getByRole("menuitem", { name: "Mark as reviewed" }).click();
    await expect(row).toHaveCount(0);
  });
});
