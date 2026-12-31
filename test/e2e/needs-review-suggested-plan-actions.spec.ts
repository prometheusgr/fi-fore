import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2362: a suggested row's Other menu also delays or cancels the plan item folded into it.
const MONTH = getPreviousMonth();

async function seed(page: Page) {
  const stamp = Date.now();
  await seedOnboardedHousehold(page);
  await page.request.post("/api/accounts", { data: { name: "Card", account_type: "cash" } });
  const category = `E2E-2362-${stamp}`;
  await createCategory(page, category);
  await createForecast(page, { category, amount: -22.99, frequency: "once", target_month: MONTH, notes: `Netflix ${stamp}` });
  await createTransaction(page, { date: `${MONTH}-10`, description: `NETFLIX ${stamp}`, amount: -22.99, category, account: "Card" });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  return page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: `NETFLIX ${stamp}` });
}

test.describe("Suggested row: Delay and Cancel the folded plan item (#2362)", () => {
  test("Other lists Delay and Cancel beside Match plan to another charge", async ({ page }) => {
    const row = await seed(page);

    await row.getByTestId("row-other").click();
    await expect(row.getByRole("menuitem")).toContainText([
      "Find Match",
      "Match plan to another charge",
      "Delay",
      "Cancel",
      "Create plan item",
      "Mark as transfer",
      "Mark as reviewed",
    ]);
  });

  test("Delay opens its form in the row, backing out returns focus to Other, confirming delays the plan item", async ({ page }) => {
    const row = await seed(page);
    const other = row.getByTestId("row-other");
    const target = new Date(`${MONTH}-01T12:00:00`);
    target.setMonth(target.getMonth() + 2);
    const toMonth = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`;

    await other.click();
    await row.getByRole("menuitem", { name: "Delay", exact: true }).click();
    const form = row.locator(".delay-edit");
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: /Cancel/ }).click();
    await expect(form).toBeHidden();
    await expect(other).toBeFocused();

    await other.click();
    await row.getByRole("menuitem", { name: "Delay", exact: true }).click();
    await row.locator(".delay-month-input").fill(toMonth);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/delay") && r.request().method() === "POST"),
      row.getByRole("button", { name: /✓ Delay/ }).click(),
    ]);
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toMatchObject({ fromMonth: MONTH, toMonth });
    await expect(page.getByTestId("review-group-suggested")).toHaveCount(0);
  });

  test("Cancel opens its form in the row and confirming cancels the plan item", async ({ page }) => {
    const row = await seed(page);

    await row.getByTestId("row-other").click();
    await row.getByRole("menuitem", { name: "Cancel", exact: true }).click();
    const form = row.locator(".cancel-edit");
    await expect(form).toBeVisible();

    page.once("dialog", (dialog) => dialog.accept());
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/cancel") && r.request().method() === "POST"),
      form.getByRole("button", { name: /Confirm Cancel/ }).click(),
    ]);
    expect(response.ok()).toBeTruthy();
    await expect(page.getByTestId("review-group-suggested")).toHaveCount(0);
  });
});
