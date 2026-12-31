import fs from "node:fs";
import { test, expect } from "./fixtures";
import { createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { readWorkbook, sheetValues, serialToDate } from "../helpers/readXlsx";

// Download as Excel (#1302): Backup & Restore › Export downloads one workbook the household's spreadsheet opens.

test.describe("Download as Excel (#1302)", () => {
  test("downloads one workbook with the plan, months, transactions and readings", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const tag = `${Date.now()}`;
    const month = getCurrentMonth();
    const year = month.slice(0, 4);
    await createTransaction(page, {
      date: `${month}-02`,
      account: "Chase Checking 4417",
      description: `Excel export coffee ${tag}`,
      amount: -42.5,
      category: "Dining",
    });
    await createForecast(page, { category: "Dining", amount: -60, frequency: "monthly", target_month: month, notes: `Coffee plan ${tag}` });

    await page.goto("/api/backup");
    const card = page.getByTestId("export-card");
    await expect(card.getByRole("heading", { name: "Export" })).toBeVisible();
    await expect(card.getByLabel("Year for months and readings")).toHaveValue(year);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      card.getByRole("button", { name: "Download as Excel" }).click(),
    ]);

    expect(download.suggestedFilename()).toMatch(new RegExp(`^fi-fore-${year}-\\d{4}-\\d{2}-\\d{2}\\.xlsx$`));
    const book = readWorkbook(fs.readFileSync(await download.path()));
    expect(book.sheetNames).toEqual(["Plan", "Months", "Transactions", "Readings"]);

    const [header, ...rows] = sheetValues(book.sheets.Transactions);
    const coffee = rows.find((row) => row[header.indexOf("Description")] === `Excel export coffee ${tag}`);
    expect(coffee).toBeDefined();
    expect(serialToDate(coffee![header.indexOf("Date")])).toBe(`${month}-02`);
    expect(coffee![header.indexOf("Amount")]).toBe(-42.5);
    expect(coffee![header.indexOf("Account")]).toMatch(/^Cash account \d+$/);

    const [planHeader, ...planRows] = sheetValues(book.sheets.Plan);
    expect(planRows.some((row) => row[planHeader.indexOf("Transaction matching text")] === `Coffee plan ${tag}`)).toBe(true);
    expect(book.allText).not.toContain("Chase Checking 4417");
    await expect(page).toHaveURL(/\/api\/backup$/);
  });
});
