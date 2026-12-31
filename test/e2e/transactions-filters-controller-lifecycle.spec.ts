import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, seedOnboardedHousehold } from "./helpers/test-data";

// #915, #2429: the Transactions top bar is driven by public/transactions-filters-controller.js,
// with no inline handlers in the markup, and keeps working after an htmx swap or Back.

const FILTERS = '[data-testid="transaction-filters"]';

const filters = (page: Page) => page.locator(FILTERS);
const panel = (page: Page) => page.getByTestId("txn-filter-panel");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search transactions" });

async function openPanel(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(panel(page)).toBeVisible();
}

test.describe("Transactions filters - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("has no inline handlers", async ({ page }) => {
    await page.goto("/api/transactions");
    await expect(page.locator(FILTERS)).toBeVisible();
    const count = await page.evaluate(() => {
      const roots = Array.from(document.querySelectorAll("#txn-filter-form, #txn-results"));
      if (roots.length !== 2) return -1;
      return roots.flatMap((root) => [root, ...Array.from(root.querySelectorAll("*"))]).filter((el) =>
        ["onclick", "onchange", "oninput", "onsubmit"].some((attr) => el.hasAttribute(attr)),
      ).length;
    });
    expect(count).toBe(0);
  });

  test("has one Transactions heading and no filter card, tiles or view toggle (#1107)", async ({ page }) => {
    await page.goto("/api/transactions");
    await expect(page.getByRole("heading", { name: "Transactions" })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Filter Transactions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Grouped" })).toHaveCount(0);
    await expect(search(page)).toBeVisible();
  });

  test("Filters toggles the panel and says whether it is open", async ({ page }) => {
    await page.goto("/api/transactions");
    const toggle = page.getByRole("button", { name: "Filters" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel(page)).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel(page).getByLabel("From", { exact: true })).toBeFocused();
    await toggle.click();
    await expect(panel(page)).toBeHidden();
  });

  test("picking a category reloads the list filtered to it", async ({ page }) => {
    const category = `E2E-FILTER-${Date.now()}`;
    await createCategory(page, category);
    await page.goto("/api/transactions");
    await openPanel(page);
    await panel(page).getByLabel("Category", { exact: true }).selectOption({ label: category });
    await expect(page).toHaveURL(new RegExp(`category=${encodeURIComponent(category)}`));
    await expect(panel(page).getByLabel("Category", { exact: true })).toHaveValue(category);
  });

  test("unticking an account type reloads without it", async ({ page }) => {
    await page.goto("/api/transactions");
    await openPanel(page);
    await panel(page).getByLabel("Credit").uncheck();
    await expect(page).toHaveURL(/accountType=cash&accountType=investment/);
    await expect(panel(page).getByLabel("Credit")).not.toBeChecked();
  });

  test("Clear all resets every filter and the search box", async ({ page }) => {
    await page.goto("/api/transactions?description=coffee&accountType=cash");
    await expect(search(page)).toHaveValue("coffee");
    await filters(page).getByRole("button", { name: "Clear all" }).click();
    await expect(page).toHaveURL(/accountType=cash&accountType=credit&accountType=investment/);
    await expect(page).not.toHaveURL(/description=/);
    await expect(search(page)).toHaveValue("");
    await expect(page.getByTestId("transaction-filter-chips")).toHaveCount(0);
  });

  test("removing a chip drops only that filter (#1451)", async ({ page }) => {
    await page.goto("/api/transactions?description=coffee&dateFrom=2026-01-01&accountType=cash");
    const chips = page.getByTestId("transaction-filter-chips");
    await expect(chips.getByRole("button", { name: /^Remove filter:/ })).toHaveCount(2);

    await chips.getByRole("button", { name: /^Remove filter: From / }).click();
    await expect(page).not.toHaveURL(/dateFrom=/);
    await expect(page).toHaveURL(/description=coffee/);
    await expect(search(page)).toHaveValue("coffee");

    await page.getByTestId("transaction-filter-chips").getByRole("button", { name: "Remove filter: Account types Cash" }).click();
    await expect(page).toHaveURL(/accountType=cash&accountType=credit&accountType=investment/);
    await openPanel(page);
    await expect(panel(page).getByLabel("Credit")).toBeChecked();
  });

  test("a drill-down filter survives removing another chip, and has its own chip (#1451)", async ({ page }) => {
    await page.goto("/api/transactions?categoryLeaf=Coffee&dateFrom=2026-01-01");
    const chips = page.getByTestId("transaction-filter-chips");
    await chips.getByRole("button", { name: /^Remove filter: From / }).click();
    await expect(page).toHaveURL(/categoryLeaf=Coffee/);
    await expect(page).not.toHaveURL(/dateFrom=/);
    await page.getByTestId("transaction-filter-chips").getByRole("button", { name: "Remove filter: Category Coffee" }).click();
    await expect(page).not.toHaveURL(/categoryLeaf=/);
    await expect(page.getByTestId("transaction-filter-chips")).toHaveCount(0);
  });

  test("picking another category or bucket replaces a drill-down instead of stacking on it (#1451)", async ({ page }) => {
    const category = `E2E-PICK-${Date.now()}`;
    await createCategory(page, category);
    await page.goto("/api/transactions?categoryLeaf=Coffee&bucketAssumed=Needs");
    await openPanel(page);
    await panel(page).getByLabel("Category", { exact: true }).selectOption({ label: category });
    await expect(page).toHaveURL(new RegExp(`category=${encodeURIComponent(category)}`));
    await expect(page).not.toHaveURL(/categoryLeaf=/);
    await expect(page).toHaveURL(/bucketAssumed=Needs/);
    await panel(page).getByLabel("Bucket", { exact: true }).selectOption({ label: "No category" });
    await expect(page).not.toHaveURL(/bucketAssumed=/);
  });

  test("a chip is reachable and removable by keyboard (#1451)", async ({ page }) => {
    await page.goto("/api/transactions?dateFrom=2026-01-01");
    const chip = page.getByTestId("transaction-filter-chips").getByRole("button", { name: /^Remove filter: From / });
    await chip.focus();
    await expect(chip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/dateFrom=/);
  });

  test("groups the panel under Period, Account, Category and Amount, with one control height (#1451, #1107)", async ({ page }) => {
    await page.goto("/api/transactions");
    await openPanel(page);
    for (const name of ["Period", "Account", "Category", "Amount"]) {
      await expect(panel(page).getByRole("group", { name, exact: true })).toBeVisible();
    }
    await expect(panel(page).getByRole("group", { name: "Period" }).getByLabel("From", { exact: true })).toBeVisible();
    const dateHeight = (await panel(page).getByLabel("From", { exact: true }).boundingBox())!.height;
    const selectHeight = (await panel(page).getByLabel("Category", { exact: true }).boundingBox())!.height;
    expect(Math.abs(selectHeight - dateHeight)).toBeLessThanOrEqual(2);
  });

  // The table's own phone layout is #1478 / #1227; this guards the top bar only.
  test("the top bar, open panel and chips fit a 390px screen (#1451)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/api/transactions?description=coffee&dateFrom=2026-01-01&accountType=cash");
    await expect(page.getByTestId("transaction-filter-chips")).toBeVisible();
    await openPanel(page);
    const overflowing = await filters(page).evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll("*"))].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length,
    );
    expect(overflowing).toBe(0);
    const chip = page.getByTestId("transaction-filter-chips").getByRole("button", { name: /^Remove filter:/ }).first();
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test("still filters after arriving through an htmx swap", async ({ page }) => {
    await page.goto("/days");
    await page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click();
    await expect(filters(page)).toHaveAttribute("data-bound", "true");
    await search(page).fill("coffee");
    await search(page).press("Enter");
    await expect(page).toHaveURL(/description=coffee/);
  });

  test("still filters after Back restores the page from history", async ({ page }) => {
    await page.goto("/api/transactions");
    await search(page).fill("coffee");
    await expect(page).toHaveURL(/description=coffee/);
    await page.goBack();
    await expect(page).not.toHaveURL(/description=/);
    await search(page).fill("tea");
    await expect(page).toHaveURL(/description=tea/);
    await openPanel(page);
    await expect(panel(page).getByTestId("select-search-input")).toHaveCount(1);
    await panel(page).getByTestId("select-search-input").fill("Uncategorized");
    await expect(panel(page).locator('select#category option[value="__no_category__"]')).not.toHaveAttribute("hidden", "");
    await expect(panel(page).locator("select#category option:not([value='']):not([value='__no_category__'])").first()).toHaveAttribute("hidden", "");
  });

  test("changing Sort keeps a drill-down filter that has no control of its own (#2483)", async ({ page }) => {
    await page.goto("/api/transactions?unplanned=1&month=2026-11");
    await page.getByLabel("Sort").selectOption({ label: "Oldest first" });
    await expect(page).toHaveURL(/sort=date(%3A|:)ASC/);
    await expect(page).toHaveURL(/unplanned=1/);
    await expect(page).toHaveURL(/month=2026-11/);
  });

  test("after Back the form matches the restored list (#2483)", async ({ page }) => {
    await page.goto("/api/transactions");
    await page.locator('[data-testid="txn-show"] [data-show="not-in-plan"]').click();
    await expect(page).toHaveURL(/show=not-in-plan/);
    await page.goBack();
    await expect(page).not.toHaveURL(/show=/);
    await expect(page.locator('#txn-filter-form input[name="show"]')).toHaveValue("");
    await page.getByLabel("Sort").selectOption({ label: "Oldest first" });
    await expect(page).toHaveURL(/sort=date(%3A|:)ASC/);
    await expect(page).not.toHaveURL(/show=/);
  });

  test("Enter in the search box sends the search once, however Enter is handled (#2483)", async ({ page }) => {
    await page.clock.install();
    await page.goto("/api/transactions");
    await page.evaluate(() => {
      const events: string[] = [];
      (window as unknown as { htmxEvents: string[] }).htmxEvents = events;
      document.addEventListener("htmx:beforeRequest", () => events.push("request"));
    });
    await search(page).fill("coffee");
    await search(page).press("Enter");
    await expect(page).toHaveURL(/description=coffee/);
    await page.clock.fastForward(1000);
    const events = await page.evaluate(() => (window as unknown as { htmxEvents: string[] }).htmxEvents);
    expect(events).toEqual(["request"]);
  });

});
