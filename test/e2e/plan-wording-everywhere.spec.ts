import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getNextMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2213: Days, Months, Years and the check-in say Plan or planned, never Forecast; the plan is the budget and forecast in one.

const RENT = "E2E-2213-Rent";
const FUN = "E2E-2213-Fun";
const PLAN_ITEMS_DESCRIPTION = "Your budget and forecast in one: what you expect to come in and go out.";

// Visible words and the names a screen reader or tooltip gives; ids, classes and URLs are not read.
async function forecastWords(page: Page): Promise<string[]> {
  return page.evaluate((allowed) => {
    const mentions = (text: string) => /forecast/i.test(text.split(allowed).join(" "));
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null || el.tagName === "BODY";
    const hits = new Set<string>();
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el) || ["SCRIPT", "STYLE", "TEMPLATE"].includes(el.tagName)) continue;
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && mentions(node.textContent ?? "")) hits.add(`text: ${node.textContent!.trim().replace(/\s+/g, " ")}`);
      }
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = el.getAttribute(name);
        if (value && mentions(value)) hits.add(`${name}: ${value}`);
      }
    }
    if (mentions(document.title)) hits.add(`document.title: ${document.title}`);
    return [...hits];
  }, PLAN_ITEMS_DESCRIPTION);
}

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  for (const [name, type] of [["Plan Checking", "cash"], ["Plan Visa", "credit"]]) {
    const res = await page.request.post("/api/accounts", { data: { name, account_type: type } });
    expect(res.ok()).toBe(true);
  }
  await createCategory(page, RENT);
  await createCategory(page, FUN);
  for (const month of [getPreviousMonth(getCurrentMonth()), getCurrentMonth()]) {
    await createTransaction(page, { date: `${month}-01`, account: "Plan Checking", description: "Pay", amount: 5000, category: "Income" });
    await createTransaction(page, { date: `${month}-02`, account: "Plan Checking", description: "Rent", amount: -1500, category: RENT });
    await createTransaction(page, { date: `${month}-03`, account: "Plan Visa", description: "Concert", amount: -120, category: FUN });
  }
  await createForecast(page, { category: "Income", amount: 5000, frequency: "monthly", account_type: "cash" });
  await createForecast(page, { category: RENT, amount: -1500, frequency: "monthly", account_type: "cash" });
  await createForecast(page, { category: FUN, amount: -200, frequency: "monthly", account_type: "credit" });
}

async function scan(page: Page, url: string): Promise<string[]> {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  return (await forecastWords(page)).map((hit) => `${url} → ${hit}`);
}

test.describe("Plan, never Forecast, across Days, Months, Years and the check-in (#2213)", () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("Home and Days, this month, last month and next month", async ({ page }) => {
    const hits: string[] = [];
    for (const url of ["/home", `/days?month=${getCurrentMonth()}`, `/days?month=${getPreviousMonth(getCurrentMonth())}`, `/days?month=${getNextMonth()}`]) {
      hits.push(...(await scan(page, url)));
    }
    expect(hits).toEqual([]);
  });

  test("the check-in and Needs Review", async ({ page }) => {
    const hits = await scan(page, `/api/reconciliation/${getCurrentMonth()}`);
    expect(hits).toEqual([]);
  });

  test("Month and How it adds up", async ({ page }) => {
    const month = getCurrentMonth();
    const hits: string[] = [];
    for (const url of ["/api/month", `/api/month/mix?month=${month}&breakdown=forecast`]) {
      hits.push(...(await scan(page, url)));
    }
    expect(hits).toEqual([]);
  });

  test("Year and a card's page", async ({ page }) => {
    const hits: string[] = [];
    for (const url of ["/years", "/api/accounts/credit"]) {
      hits.push(...(await scan(page, url)));
    }
    expect(hits).toEqual([]);
  });

  test("Transactions", async ({ page }) => {
    expect(await scan(page, "/api/transactions")).toEqual([]);
  });
});
