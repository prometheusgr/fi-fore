import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getPreviousMonth } from "./helpers/test-data";

// #2284: every category picker filters as you type and shows the hierarchy (children indented
// under their parent); on the shared row the filter is focused on open and Enter saves the first match.

const MONTH = getPreviousMonth();
const NBSP = " ";

async function createParent(page: Page, name: string): Promise<number> {
  const res = await page.request.post("/api/categories/quick", { data: { name } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).categoryId;
}

async function seed(page: Page) {
  const stamp = Date.now();
  const parent = `Zork-${stamp}`;
  const child = `Pantry-${stamp}`;
  const current = `Quince-${stamp}`;
  const unrelated = `Mango-${stamp}`;
  const parentId = await createParent(page, parent);
  await createCategory(page, child, parentId);
  await createCategory(page, current);
  await createCategory(page, unrelated);
  const description = `PICKER STORE ${stamp}`;
  await createTransaction(page, { date: `${MONTH}-05`, account: "Checking", description, amount: -12, category: current });
  return { stamp, parent, child, current, unrelated, description };
}

const shownOptions = (select: Locator) =>
  select.evaluate((el: HTMLSelectElement) =>
    Array.from(el.options)
      .filter((option) => !option.hidden)
      .map((option) => option.text.trim()),
  );

const row = (page: Page, text: string) =>
  page.locator('#needs-review-section [data-testid="txn-row"]').filter({ hasText: text });

async function openRowPicker(page: Page, description: string) {
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  const target = row(page, description);
  await target.getByTestId("transaction-category-button").click();
  const picker = target.getByTestId("txn-row-picker");
  await expect(picker).toBeVisible();
  return { target, picker };
}

test.describe("Category picker (#2284)", () => {
  test("the shared row picker opens on a focused filter above a visible, indented list", async ({ page }) => {
    const { description, child } = await seed(page);
    const { picker } = await openRowPicker(page, description);

    await expect(picker.getByTestId("select-search-input").first()).toBeFocused();
    const select = picker.getByTestId("txn-row-select");
    expect(Number(await select.getAttribute("size"))).toBeGreaterThan(1);
    await expect(select.locator(`option[value="${child}"]`)).toHaveText(`${NBSP}${NBSP}${child}`);
  });

  test("typing a child's name keeps its parent shown; typing the parent shows its children", async ({ page }) => {
    const { description, parent, child, unrelated } = await seed(page);
    const { picker } = await openRowPicker(page, description);
    const filter = picker.getByTestId("select-search-input").first();
    const select = picker.getByTestId("txn-row-select");

    await filter.fill("pantry");
    let shown = await shownOptions(select);
    expect(shown).toContain(parent);
    expect(shown).toContain(child);
    expect(shown).not.toContain(unrelated);

    await filter.fill("zork");
    shown = await shownOptions(select);
    expect(shown).toContain(child);
    expect(shown).not.toContain(unrelated);
  });

  test("Enter in the filter saves the first matching category", async ({ page }) => {
    const { description, stamp, child } = await seed(page);
    const { picker } = await openRowPicker(page, description);
    const filter = picker.getByTestId("select-search-input").first();

    await filter.fill(`pantry-${stamp}`);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/category") && r.request().method() === "PATCH"),
      filter.press("Enter"),
    ]);

    await expect(row(page, description).locator('[data-fact="category"] .txn-row-value')).toHaveText(child);
  });

  test("Escape in the filter closes the picker unchanged", async ({ page }) => {
    const { description, current } = await seed(page);
    const { target, picker } = await openRowPicker(page, description);

    await picker.getByTestId("select-search-input").first().fill("pantry");
    await picker.getByTestId("select-search-input").first().press("Escape");

    await expect(picker).toHaveCount(0);
    await expect(target.locator('[data-fact="category"] .txn-row-value')).toHaveText(current);
  });

  test("the plan line picker on Categories filters too and keeps a match's parent", async ({ page }) => {
    const { stamp, parent, child, current, unrelated } = await seed(page);
    const forecast = await createForecast(page, { category: current, amount: -50, frequency: "once", target_month: MONTH, notes: `Plan ${stamp}` });
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    await page.waitForLoadState("networkidle");
    const view = page.locator('[data-testid="category-view"]');
    await view.locator('[data-testid="category-row"]').filter({ hasText: current }).getByTestId("category-toggle").click();
    await view.locator(`[data-testid="forecast-category-button"][data-forecast-id="${forecast.id}"]`).click();
    const picker = view.getByTestId("forecast-category-picker");
    const select = picker.getByTestId("forecast-category-select");
    await expect(select.locator(`option[value="${child}"]`)).toHaveCount(1);

    await picker.getByTestId("select-search-input").first().fill("pantry");
    const shown = await shownOptions(select);
    expect(shown.some((text) => text.endsWith(parent))).toBe(true);
    expect(shown.some((text) => text.endsWith(child))).toBe(true);
    expect(shown.some((text) => text.endsWith(unrelated))).toBe(false);
  });
});
