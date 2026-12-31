import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2727: tick Transactions rows, or all matching the filter, and add or remove one label for all of them, with Undo.

interface Seeded {
  category: string;
  inRange: string[];
  outside: string;
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-BULK-${stamp}`;
  await createCategory(page, category);
  const month = getCurrentMonth();
  const inRange: string[] = [];
  for (const day of ["05", "06", "07", "08", "09"]) {
    const description = `E2E-Bulk-Lumber-${day}-${stamp}`;
    await createTransaction(page, { date: `${month}-${day}`, description, amount: -40, category });
    inRange.push(description);
  }
  const outside = `E2E-Bulk-Other-${stamp}`;
  await createTransaction(page, { date: `${month}-20`, description: outside, amount: -9, category });
  return { category, inRange, outside };
}

const rowOf = (page: Page, description: string) => page.getByTestId("txn-row").filter({ hasText: description });
const bar = (page: Page) => page.getByTestId("txn-bulk-bar");
const apply = (page: Page, name: "Add label" | "Remove label") =>
  Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/labels/bulk") && r.request().method() === "POST" && !r.url().endsWith("/restore")),
    bar(page).getByRole("button", { name }).click(),
  ]);

test.describe("Transactions bulk label (#2727)", () => {
  test("filter by category and dates, select all matching across pages, label, then filter by the label", async ({ page }) => {
    const { category, inRange, outside } = await seed(page);
    const month = getCurrentMonth();
    await page.goto(`/api/transactions?category=${encodeURIComponent(category)}&dateFrom=${month}-05&dateTo=${month}-09&limit=2`);
    await expect(page.getByTestId("txn-row")).toHaveCount(2);
    await expect(bar(page)).toBeHidden();

    await page.getByLabel("Select all on this page").check();
    await expect(bar(page)).toBeVisible();
    await expect(page.getByTestId("txn-bulk-count")).toHaveText("2 selected");
    await page.getByRole("button", { name: "Select all 5 matching" }).click();
    await expect(page.getByTestId("txn-bulk-count")).toHaveText("All 5 matching selected");

    await page.getByTestId("txn-bulk-label").fill("renovation-2026");
    await apply(page, "Add label");
    await expect(page.getByTestId("undo-notice")).toContainText('Added "renovation-2026" to 5 transactions.');
    await expect(bar(page)).toBeHidden();

    await page.goto(`/api/transactions?category=${encodeURIComponent(category)}&label=renovation-2026&limit=50`);
    for (const description of inRange) await expect(rowOf(page, description)).toBeVisible();
    await expect(rowOf(page, outside)).toHaveCount(0);
  });

  test("a ticked row takes a label and Remove label takes it off; Undo puts it back", async ({ page }) => {
    const { category, inRange } = await seed(page);
    await page.goto(`/api/transactions?category=${encodeURIComponent(category)}`);
    const [first, second] = inRange;

    await rowOf(page, first).getByRole("checkbox", { name: `Select ${first}` }).check();
    await expect(page.getByTestId("txn-bulk-count")).toHaveText("1 selected");
    await expect(page.getByTestId("txn-select-matching")).toBeHidden();
    await page.getByTestId("txn-bulk-label").fill("shared-cost");
    await apply(page, "Add label");
    await expect(rowOf(page, first).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveText(["shared-cost"]);
    await expect(rowOf(page, second).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveCount(0);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(rowOf(page, first).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveCount(0);

    await rowOf(page, first).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("shared-cost");
    await apply(page, "Add label");
    await expect(rowOf(page, first).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveText(["shared-cost"]);
    await rowOf(page, first).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("shared-cost");
    await apply(page, "Remove label");
    await expect(page.getByTestId("undo-notice")).toContainText('Removed "shared-cost" from 1 transaction.');
    await expect(rowOf(page, first).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveCount(0);
  });

  test("shift-click ticks the rows between, and an empty label asks for one", async ({ page }) => {
    const { category, inRange } = await seed(page);
    await page.goto(`/api/transactions?category=${encodeURIComponent(category)}&sort=date:ASC`);
    await rowOf(page, inRange[0]).getByRole("checkbox").check();
    await rowOf(page, inRange[3]).getByRole("checkbox").click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("txn-bulk-count")).toHaveText("4 selected");
    await bar(page).getByRole("button", { name: "Add label" }).click();
    await expect(page.getByTestId("txn-bulk-error")).toHaveText("Type a label first.");
    await bar(page).getByRole("button", { name: "Clear" }).click();
    await expect(bar(page)).toBeHidden();
  });

  test("controller lifecycle: no inline handlers, and it works once after arriving through an htmx swap", async ({ page }) => {
    const { category, inRange } = await seed(page);
    await page.goto("/days");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click());
    await page.goto(`/api/transactions?category=${encodeURIComponent(category)}`);
    const inline = await page.getByTestId("txn-bulk").evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll("*"))].filter((el) => Array.from(el.attributes).some((a) => a.name.startsWith("on"))).length,
    );
    expect(inline).toBe(0);
    await rowOf(page, inRange[0]).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("once");
    let posts = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/labels/bulk") && r.method() === "POST") posts += 1;
    });
    await apply(page, "Add label");
    await expect(rowOf(page, inRange[0]).getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveText(["once"]);
    expect(posts).toBe(1);
  });
});
