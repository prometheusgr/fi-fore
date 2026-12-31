import type { Locator, Page } from "@playwright/test";
import { planRowAction } from "./helpers/planItems";
import { withHtmxSwap } from "./helpers/htmx";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

// #1141: custom labels on Transactions rows and the forecast form, and the Label filter.
// #2428: a row with no labels shows none; Edit labels under ⋯ opens the editor, the pencil once it has some.

interface Seeded {
  category: string;
  first: { id: number; description: string };
  second: { id: number; description: string };
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-LBL-${stamp}`;
  await createCategory(page, category);
  const date = `${getCurrentMonth()}-05`;
  const firstDescription = `E2E-Labels-Depot-${stamp}`;
  const secondDescription = `E2E-Labels-Coffee-${stamp}`;
  const first = await createTransaction(page, { date, description: firstDescription, amount: -84.12, category });
  const second = await createTransaction(page, { date, description: secondDescription, amount: -4.5, category });
  return {
    category,
    first: { id: first.id, description: firstDescription },
    second: { id: second.id, description: secondDescription },
  };
}

const rowOf = (page: Page, description: string): Locator =>
  page.getByTestId("txn-row").filter({ hasText: description });

const labelsOf = (row: Locator): Locator => row.getByTestId("transaction-labels");

const chipsOf = (row: Locator): Locator => row.getByTestId("transaction-labels-chips").locator(".label-chip");

async function openLabels(row: Locator, description: string): Promise<void> {
  const pencil = row.getByRole("button", { name: `Change labels of ${description}` });
  if (await pencil.isVisible()) await pencil.click();
  else await chooseOther(row, "Edit labels");
}

async function saveLabels(page: Page, row: Locator, description: string, names: string[]): Promise<void> {
  await openLabels(row, description);
  const input = row.getByLabel("Labels", { exact: true });
  await expect(input).toBeFocused();
  for (const name of names) {
    await input.fill(name);
    await input.press("Enter");
  }
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
    row.getByTestId("transaction-labels-save").click(),
  ]);
}

test.describe("Transaction labels (#1141)", () => {
  test("label a row, filter by the label, then remove it", async ({ page }) => {
    const { first, second } = await seed(page);
    await page.goto("/api/transactions");
    const row = rowOf(page, first.description);
    await expect(labelsOf(row)).toBeHidden();

    await saveLabels(page, row, first.description, ["rental-oak-st", "Shared  Apt"]);
    await expect(row.getByTestId("transaction-labels-picker")).toBeHidden();
    await expect(chipsOf(row)).toHaveText(["rental-oak-st", "Shared Apt"]);
    await expect(row.getByRole("button", { name: `Change labels of ${first.description}` })).toBeFocused();

    await page.reload();
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByTestId("txn-filter-panel").getByLabel("Label", { exact: true }).selectOption("rental-oak-st");
    await expect(page).toHaveURL(/label=rental-oak-st/);
    await expect(rowOf(page, first.description)).toBeVisible();
    await expect(rowOf(page, second.description)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove filter: Label rental-oak-st" })).toBeVisible();

    const filtered = rowOf(page, first.description);
    await filtered.getByRole("button", { name: `Change labels of ${first.description}` }).click();
    await filtered.getByRole("button", { name: "Remove label rental-oak-st" }).click();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      filtered.getByTestId("transaction-labels-save").click(),
    ]);
    await expect(chipsOf(filtered)).toHaveText(["Shared Apt"]);

    await page.getByRole("button", { name: "Remove filter: Label rental-oak-st" }).click();
    await expect(page).not.toHaveURL(/label=/);
    await expect(rowOf(page, second.description)).toBeVisible();
  });

  test("keeps one spelling: a label typed in another case reuses the first", async ({ page }) => {
    const { first, second } = await seed(page);
    await page.goto("/api/transactions");
    await saveLabels(page, rowOf(page, first.description), first.description, ["remodel-2027"]);
    await saveLabels(page, rowOf(page, second.description), second.description, ["REMODEL-2027"]);
    await expect(chipsOf(rowOf(page, second.description))).toHaveText(["remodel-2027"]);
  });

  test("Escape cancels without saving and Enter in the empty field saves, from the keyboard alone", async ({ page }) => {
    const { first } = await seed(page);
    await page.goto("/api/transactions");
    const row = rowOf(page, first.description);
    const more = row.getByTestId("row-other");

    await more.focus();
    await page.keyboard.press("Enter");
    await row.getByRole("menuitem", { name: "Edit labels" }).focus();
    await page.keyboard.press("Enter");
    const input = row.getByLabel("Labels", { exact: true });
    await expect(input).toBeFocused();
    await page.keyboard.type("dropped");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(row.getByTestId("transaction-labels-picker")).toBeHidden();
    await expect(more).toBeFocused();
    await expect(labelsOf(row)).toBeHidden();

    await page.keyboard.press("Enter");
    await row.getByRole("menuitem", { name: "Edit labels" }).focus();
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await expect(row.getByRole("button", { name: "Remove label dropped" })).toHaveCount(0);
    await page.keyboard.type("kept,");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      page.keyboard.press("Enter"),
    ]);
    await expect(chipsOf(row)).toHaveText(["kept"]);
  });

  test("a row matched to a labelled forecast shows its labels; its own labels win", async ({ page }) => {
    const { category, first } = await seed(page);
    const forecast = await createForecast(page, { category, amount: -84.12, frequency: "monthly", target_month: getCurrentMonth(), notes: "Remodel" });
    const put = await page.request.put(`/api/forecast/items/${forecast.id}`, {
      data: { category, amount: -84.12, frequency: "monthly", target_month: getCurrentMonth(), notes: "Remodel", labels: ["remodel-2027"] },
    });
    expect(put.ok()).toBe(true);
    await createMatch(page, { forecastItemId: forecast.id, transactionId: first.id, forecastMonth: getCurrentMonth() });

    await page.goto("/api/transactions");
    const row = rowOf(page, first.description);
    await expect(chipsOf(row)).toHaveText(["remodel-2027"]);
    await expect(labelsOf(row)).toContainText("from plan");

    await row.getByRole("button", { name: `Change labels of ${first.description}` }).click();
    await row.getByRole("button", { name: "Remove label remodel-2027" }).click();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      row.getByTestId("transaction-labels-save").click(),
    ]);
    await expect(labelsOf(row)).toBeHidden();
    await expect(labelsOf(row)).not.toContainText("from plan");

    await openLabels(row, first.description);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      row.getByRole("button", { name: "Use plan's labels" }).click(),
    ]);
    await expect(chipsOf(row)).toHaveText(["remodel-2027"]);
  });

  test("the forecast form saves labels and shows them again on Edit", async ({ page }) => {
    const { category } = await seed(page);
    const notes = `E2E-Labels-Plan-${Date.now()}`;
    await createForecast(page, { category, amount: -60, frequency: "monthly", target_month: getCurrentMonth(), notes });
    await page.goto("/api/forecasts");
    await planRowAction(page, "Edit", notes);
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toHaveClass(/active/);
    const input = modal.getByLabel("Labels", { exact: true });
    await input.fill("shared-apt");
    await input.press("Enter");
    await expect(modal).toHaveClass(/active/);
    await expect(modal.getByRole("button", { name: "Remove label shared-apt" })).toBeVisible();
    await withHtmxSwap(page, () => modal.getByRole("button", { name: "Save changes" }).click());
    await expect(modal).not.toHaveClass(/active/);

    await planRowAction(page, "Edit", notes);
    await expect(modal.getByRole("button", { name: "Remove label shared-apt" })).toBeVisible();
  });

  test("a label typed before the Edit modal's saved labels arrive is kept next to them (#2360)", async ({ page }) => {
    const { category } = await seed(page);
    const notes = `E2E-Labels-Slow-${Date.now()}`;
    const res = await page.request.post("/api/forecast/items", {
      data: { category, amount: -60, frequency: "monthly", target_month: getCurrentMonth(), notes, labels: ["saved-one"] },
    });
    expect(res.ok()).toBe(true);
    await page.goto("/api/forecasts");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/forecast\/items\/\d+\/labels$/, async (route) => {
      await gate;
      await route.continue();
    });
    await planRowAction(page, "Edit", notes);
    const modal = page.getByTestId("forecast-modal");
    const input = modal.getByLabel("Labels", { exact: true });
    await input.fill("typed-early");
    await input.press("Enter");
    await input.fill("half-typed");
    release();
    await expect(modal.getByRole("button", { name: "Remove label saved-one" })).toBeVisible();
    await expect(modal.getByRole("button", { name: "Remove label typed-early" })).toBeVisible();
    await expect(input).toHaveValue("half-typed");
  });

  test("Save pressed before the Edit modal's labels arrive keeps the saved and the typed labels (#2363)", async ({ page }) => {
    const { category } = await seed(page);
    const notes = `E2E-Labels-SaveEarly-${Date.now()}`;
    const res = await page.request.post("/api/forecast/items", {
      data: { category, amount: -60, frequency: "monthly", target_month: getCurrentMonth(), notes, labels: ["saved-one"] },
    });
    expect(res.ok()).toBe(true);
    const id = (await res.json()).data.item.id;
    await page.goto("/api/forecasts");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/forecast\/items\/\d+\/labels$/, async (route) => {
      await gate;
      await route.continue();
    });
    await planRowAction(page, "Edit", notes);
    const modal = page.getByTestId("forecast-modal");
    const input = modal.getByLabel("Labels", { exact: true });
    await input.fill("typed-early");
    await input.press("Enter");
    const saved = page.waitForResponse((r) => /\/api\/forecast\/items\/\d+$/.test(r.url()) && r.request().method() === "PUT");
    await modal.getByRole("button", { name: "Save changes" }).click();
    release();
    await saved;
    await expect(modal).not.toHaveClass(/active/);

    await page.unroute(/\/api\/forecast\/items\/\d+\/labels$/);
    const labels = await page.request.get(`/api/forecast/items/${id}/labels`);
    expect((await labels.json()).data.labels.sort()).toEqual(["saved-one", "typed-early"]);
  });
});
