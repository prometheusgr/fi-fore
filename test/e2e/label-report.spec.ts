import fs from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { readWorkbook, sheetValues } from "../helpers/readXlsx";

// #1143: Setup › Label report: pick a label, see its total and transactions, and download it three ways.

interface Seeded {
  label: string;
  paint: string;
  lumber: string;
  lumberId: number;
}

async function seedLabel(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const month = getCurrentMonth();
  const label = `Reno ${stamp}`;
  const paint = `Paint store ${stamp}`;
  const lumber = `Lumber yard ${stamp}`;
  const first = await createTransaction(page, { date: `${month}-02`, description: paint, amount: -49.5, category: "Home" });
  const second = await createTransaction(page, { date: `${month}-05`, description: lumber, amount: -250.5, category: "Home" });
  for (const { id } of [first, second]) {
    const res = await page.request.put(`/api/transactions/${id}/labels`, { data: { labels: [label] } });
    expect(res.ok()).toBe(true);
  }
  return { label, paint, lumber, lumberId: second.id };
}

async function openReport(page: Page, label: string): Promise<void> {
  await page.goto("/api/setup");
  await withHtmxSwap(page, () => page.getByTestId("setup-link-label-report").click());
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Label report");
  await withHtmxSwap(page, () => page.getByLabel("Label", { exact: true }).selectOption(label));
}

async function exportAs(page: Page, name: string): Promise<{ filename: string; body: Buffer }> {
  await page.getByTestId("label-report-answer").getByRole("button", { name: "Export" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name }).click()]);
  return { filename: download.suggestedFilename(), body: fs.readFileSync(await download.path()) };
}

test.describe("Label report (#1143)", () => {
  test("Setup opens the report; a label shows its total and rows that open Transactions under the label", async ({ page }) => {
    const { label, paint, lumber, lumberId } = await seedLabel(page);
    await openReport(page, label);

    await expect(page).toHaveURL(/\/api\/label-report\?label=/);
    await expect(page.getByTestId("label-report-answer")).toContainText(`${label}: $300.00 spent`);
    await expect(page.getByTestId("label-report-no-plan")).toBeVisible();
    const rows = page.getByTestId("label-report-transactions").getByTestId("txn-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(paint);

    await withHtmxSwap(page, () => page.getByRole("link", { name: lumber }).click());
    await expect(page).toHaveURL(new RegExp(`/api/transactions\\?label=.*highlight=${lumberId}`));
    await expect(page.getByTestId("txn-row").filter({ hasText: lumber })).toBeVisible();
    await expect(page.getByTestId("txn-row").filter({ hasText: paint })).toHaveCount(0);
  });

  test("typing a date sends nothing until Show, which applies the range", async ({ page }) => {
    const { label } = await seedLabel(page);
    await openReport(page, label);
    const month = getCurrentMonth();
    const requests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/label-report")) requests.push(r.url());
    });
    await page.getByLabel("From", { exact: true }).fill(`${month}-03`);
    await expect(page.getByTestId("label-report-show")).toBeEnabled();
    expect(requests).toEqual([]);
    await withHtmxSwap(page, () => page.getByTestId("label-report-show").click());
    await expect(page).toHaveURL(new RegExp(`from=${month}-03`));
    await expect(page.getByTestId("label-report-answer")).toContainText(`${label}: $250.50 spent`);
  });

  test("CSV, Excel and the PDF receipt hold the page's rows and totals", async ({ page }) => {
    const { label, paint, lumber } = await seedLabel(page);
    await openReport(page, label);
    await expect(page.getByTestId("label-report-answer")).toContainText("$300.00");

    const csv = await exportAs(page, "CSV");
    expect(csv.filename).toMatch(/^fi-fore-label-Reno-.+\.csv$/);
    const text = csv.body.toString("utf8");
    expect(text.indexOf(paint)).toBeGreaterThan(0);
    expect(text.indexOf(lumber)).toBeGreaterThan(text.indexOf(paint));
    expect(text).toContain("Spent,300.00");

    const xlsx = await exportAs(page, "Excel (.xlsx)");
    expect(xlsx.filename).toMatch(/\.xlsx$/);
    const book = readWorkbook(xlsx.body);
    expect(sheetValues(book.sheets.Transactions).slice(1).map((row) => row[1])).toEqual([paint, lumber]);
    expect(sheetValues(book.sheets.Summary)[1][3]).toBe(300);

    const pdf = await exportAs(page, "PDF receipt");
    expect(pdf.filename).toMatch(/\.pdf$/);
    const receipt = pdf.body.toString("latin1");
    expect(receipt.startsWith("%PDF-")).toBe(true);
    expect(receipt).toContain(`(${label}) Tj`);
    expect(receipt).toContain("($300.00) Tj");
    await expect(page).toHaveURL(/\/api\/label-report\?/);
  });

  test.describe("with and without the label (#2289)", () => {
    async function seedOther(page: Page): Promise<void> {
      await createTransaction(page, { date: `${getCurrentMonth()}-09`, description: `Groceries ${Date.now()}`, amount: -100, category: "Food" });
    }

    for (const [name, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 800 }]] as const) {
      test(`${name}: the sentence, both readings and a row per month`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const { label } = await seedLabel(page);
        await seedOther(page);
        await openReport(page, label);

        const card = page.getByTestId("label-report-comparison");
        await expect(card.getByTestId("label-report-comparison-sentence")).toContainText(`${label} cost $300.00; without it`);
        await expect(card.getByTestId("label-report-with")).toContainText("$400.00");
        await expect(card.getByTestId("label-report-without")).toContainText("$100.00");
        await expect(card.getByTestId("label-report-month")).toHaveCount(12);
        const hit = card.getByTestId("label-report-month").filter({ hasText: "$300.00" });
        await expect(hit).toHaveCount(1);
        await expect(hit).toContainText("$400.00");
        await expect(hit).toContainText("$100.00");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        expect(overflow).toBe(false);
      });
    }

    test("CSV, Excel and the PDF receipt carry the sentence and both readings", async ({ page }) => {
      const { label } = await seedLabel(page);
      await seedOther(page);
      await openReport(page, label);
      await expect(page.getByTestId("label-report-comparison")).toBeVisible();

      const csv = (await exportAs(page, "CSV")).body.toString("utf8");
      expect(csv).toContain(`Comparison,${label} cost $300.00; without it`);
      expect(csv).toContain("Spent with label,400.00");
      expect(csv).toContain("Spent without label,100.00");

      const book = readWorkbook((await exportAs(page, "Excel (.xlsx)")).body);
      expect(sheetValues(book.sheets.Comparison).slice(1).map((row) => [row[0], row[1]])).toEqual([["With label", 400], ["Without label", 100]]);
      expect(sheetValues(book.sheets.Months)).toHaveLength(13);

      const receipt = (await exportAs(page, "PDF receipt")).body.toString("latin1");
      expect(receipt).toContain(`${label} cost $300.00; without it`);
    });
  });
});
