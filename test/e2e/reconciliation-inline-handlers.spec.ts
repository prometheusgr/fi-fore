import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";

import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";

/**
 * #304: reconciliation controls are wired by public/reconciliation-controller.js
 * through data-action, with no inline handlers, and keep working after HTMX swaps.
 */

const RECONCILIATION_UI =
  ".reconciliation-container, #match-modal, #forecast-modal";

async function inlineHandlers(page: Page): Promise<string[]> {
  return page.evaluate(
    ({ selector }) => {
      const roots = Array.from(document.querySelectorAll(selector));
      const elements = roots.flatMap((root) => [
        root,
        ...Array.from(root.querySelectorAll("*")),
      ]);
      return elements
        .filter((el) =>
          Array.from(el.attributes).some((a) => a.name.startsWith("on")),
        )
        .map((el) => el.outerHTML.slice(0, 160));
    },
    { selector: RECONCILIATION_UI },
  );
}

test.describe("Reconciliation controls use the controller, not inline handlers (#304)", () => {
  const CURRENT_MONTH = getCurrentMonth();

  async function seedAndOpen(page: Page) {
    const stamp = `${Date.now()}`;
    const category = `E2E-304 Kid's ${stamp}`;
    // Another category, so fi-fore suggests no match and each stays its own row (#2338).
    const spendCategory = `E2E-304 Spend ${stamp}`;
    await createCategory(page, category);
    await createCategory(page, spendCategory);
    await createForecast(page, {
      category,
      amount: -40,
      frequency: "monthly",
      notes: `forecast ${stamp}`,
    });
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-07`,
      description: `Txn ${stamp}`,
      amount: -12,
      category: spendCategory,
    });
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");
    return { stamp, category };
  }

  async function reload(page: Page) {
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/days?")),
      page.evaluate(() =>
        (window as unknown as AppWindow).ReconciliationController.reloadView(),
      ),
    ]);
    await expect(page.locator("#needs-review-section")).toBeVisible();
  }

  test("no inline handlers, including JS-built delay and cancel controls", async ({
    page,
  }) => {
    const { stamp } = await seedAndOpen(page);
    const row = page
      .locator(".unmatched-forecast-row")
      .filter({ hasText: `forecast ${stamp}` });

    await row.getByTestId("row-other").click();
    await row.getByRole("menuitem", { name: "Cancel" }).click();
    await expect(row.locator(".cancel-actions")).toBeVisible();

    expect(await inlineHandlers(page)).toEqual([]);
    await reload(page);
    expect(await inlineHandlers(page)).toEqual([]);
  });

  test("Needs Review controls work after an HTMX reload", async ({ page }) => {
    const { stamp } = await seedAndOpen(page);
    // Transactions loads transactions.js, whose globals must not replace the controller's.
    await withHtmxSwap(page, async () => {
      await page
        .getByTestId("nav-bar")
        .getByTestId("nav-item-transactions")
        .click();
    });
    await expect(page.locator(".reconciliation-container")).toHaveCount(0);
    await withHtmxSwap(page, async () => {
      await page.locator('.nav-bar a[hx-get="/days"]').click();
    });
    await expect(page.locator(".reconciliation-container")).toHaveCount(1);
    await reload(page);

    const section = page.locator("#needs-review-section");
    const txnCheckbox = section
      .locator(".unmatched-transaction-row")
      .filter({ hasText: `Txn ${stamp}` })
      .locator(".transaction-checkbox");
    await section.getByRole("button", { name: "Select transactions" }).click();
    await expect(txnCheckbox).toBeChecked();
    await expect(page.locator("#bulk-selection-count-inline")).not.toHaveText(
      "0 selected",
    );
    await section.getByRole("button", { name: "Clear" }).click();
    await expect(txnCheckbox).not.toBeChecked();

    await txnCheckbox.check();
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText(
      "1 selected",
    );

    const forecastRow = section
      .locator(".unmatched-forecast-row")
      .filter({ hasText: `forecast ${stamp}` });
    await forecastRow.getByTestId("row-other").click();
    await forecastRow.getByRole("menuitem", { name: "Delay" }).click();
    const delay = forecastRow.locator(".delay-edit");
    await expect(delay).toBeVisible();
    await delay.getByRole("button", { name: /Cancel/ }).click();
    await expect(delay).toBeHidden();
  });

  test("match modal opens, pages months and closes after an HTMX reload", async ({
    page,
  }) => {
    const { stamp } = await seedAndOpen(page);
    await reload(page);

    const row = page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: `Txn ${stamp}` });
    await row
      .getByRole("button", { name: /Find Match|🔗/ })
      .first()
      .click();
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible();

    const label = page.locator("#match-modal-month-label");
    const before = await label.textContent();
    await modal.locator(".btn-modal-month-next").click();
    await expect(label).not.toHaveText(before || "");

    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toBeHidden();
  });

  test("category notes edit and save, with an apostrophe in the category name", async ({
    page,
  }) => {
    const { category } = await seedAndOpen(page);
    await reload(page);
    await withHtmxSwap(page, () => page.getByTestId("days-tab-categories").click());

    const catRow = page
      .locator('[data-testid="category-view"] [data-testid="category-row"]')
      .filter({ hasText: category });
    await catRow.getByTestId("category-toggle").click();
    const notesRow = page
      .locator(".category-notes-row")
      .filter({ has: page.locator(".category-notes-display") })
      .filter({
        has: page.locator(`[data-category="${category}"]`),
      });
    await notesRow.locator(".category-notes-display").click();
    await notesRow.locator("textarea").fill("Note for #304");
    const saved = page.waitForResponse(
      (resp) =>
        resp.url().includes("/category-notes") &&
        resp.request().method() === "PUT",
    );
    await notesRow.getByRole("button", { name: "Save" }).click();
    const response = await saved;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toEqual({
      category,
      notes: "Note for #304",
    });
    await expect(notesRow.locator(".category-notes-display")).toContainText(
      "Note for #304",
    );
    await expect(notesRow.locator(".category-notes-display")).toHaveClass(
      /has-notes/,
    );

    await notesRow.locator(".category-notes-display").click();
    await notesRow.locator("textarea").fill("");
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes("/category-notes") &&
          resp.request().method() === "PUT",
      ),
      notesRow.getByRole("button", { name: "Save" }).click(),
    ]);
    await expect(notesRow.locator(".category-notes-display")).toHaveText(
      "Click to add notes...",
    );
    await expect(notesRow.locator(".category-notes-display")).toHaveClass(
      /empty/,
    );
    await expect(notesRow.locator(".category-notes-display")).not.toHaveClass(
      /has-notes/,
    );
  });

  test("forecast modal controls work without inline handlers", async ({
    page,
  }) => {
    const { stamp } = await seedAndOpen(page);
    const row = page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: `Txn ${stamp}` });
    await chooseOther(row, "Create plan item");
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();

    await modal.getByRole("button", { name: "+ New Category" }).click();
    await expect(modal.locator("#new-category-form")).toBeVisible();
    await modal
      .locator("#new-category-form")
      .getByRole("button", { name: "Cancel" })
      .click();
    await expect(modal.locator("#new-category-form")).toBeHidden();

    await modal.locator("#forecast-frequency").selectOption("once");
    await expect(modal.locator("#forecast-target-month-group")).toBeVisible();

    await modal
      .locator(".form-actions")
      .getByRole("button", { name: "Cancel" })
      .click();
    await expect(modal).toBeHidden();
  });

  test("account type filter reloads once per change", async ({ page }) => {
    await seedAndOpen(page);
    const requests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/days?")) requests.push(req.url());
    });
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("accountTypes")),
      page.locator('#account-type-filter-form input[value="credit"]').click(),
    ]);
    await page.waitForLoadState("networkidle");
    expect(requests).toHaveLength(1);
  });
});
