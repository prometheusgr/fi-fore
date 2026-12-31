import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createForecast, getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2466 (What-if: the long view first, with the 50/30/20 split kept in view): W5 at 1280 and 390.

interface WhatIfLine {
  category: string;
  title: string;
  amount: number;
  frequency: string;
  target_month: string;
  end_month?: string;
}

function monthsAhead(count: number): string {
  let month = getCurrentMonth();
  for (let i = 0; i < count; i++) month = getNextMonth(month);
  return month;
}

async function createWhatIf(page: Page, name: string, start: string, items: WhatIfLine[]): Promise<number> {
  const res = await page.request.post("/api/scenarios", { data: { name, start_month: start, items } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

async function seed(page: Page): Promise<{ car: number; child: number }> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createForecast(page, { category: "Paycheck", amount: 5700, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Home Mortgage", amount: -1650, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Groceries", amount: -620, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Savings", amount: -400, frequency: "monthly", target_month: month });
  const start = monthsAhead(3);
  const car = await createWhatIf(page, "A car", start, [
    { category: "Automotive", title: "Down payment", amount: -4000, frequency: "once", target_month: start },
    { category: "Automotive", title: "Car loan", amount: -900, frequency: "monthly", target_month: start, end_month: monthsAhead(62) },
  ]);
  const child = await createWhatIf(page, "A child", monthsAhead(9), [
    { category: "Childcare", title: "Daycare", amount: -2500, frequency: "monthly", target_month: monthsAhead(9) },
  ]);
  return { car, child };
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}

test.describe("What-if at 1280", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("leads with the answer and net worth chart, the plan's and the what-if's split in view, the change in words", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);

    await expect(page).toHaveTitle(/^What-if/);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByTestId("whatif-answer")).toContainText(/^A car leaves you \$[\d,]+ (a month|short every month)/);
    await expect(page.getByTestId("net-worth-chart").locator('polyline[data-line-style="solid"]')).toBeVisible();
    await expect(page.getByTestId("net-worth-chart").locator('polyline[data-line-style="dashed"]')).toBeVisible();

    const splits = page.getByTestId("whatif-split");
    await expect(splits).toHaveCount(2);
    for (const split of await splits.all()) {
      const box = (await split.boundingBox())!;
      expect(box.y + box.height, "split above the fold").toBeLessThanOrEqual(900);
    }
    await expect(page.getByTestId("whatif-split-change")).toHaveText(/^(Needs|Wants|Savings) \d+% → \d+%, /);
    const changed = await splits.nth(1).getAttribute("data-changed");
    await expect(splits.nth(1).locator(`.ratio-bar-segment[data-bucket="${changed}"]`)).toBeVisible();
    await noSidewaysScroll(page);
  });

  test("chips choose what-ifs into the address, Together too adds a dotted line and a column", async ({ page }) => {
    const { car, child } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);

    await page.getByTestId("whatif-chip").filter({ hasText: "A child" }).click();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}$`));
    await page.getByTestId("whatif-together").click();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}&together=1$`));
    await expect(page.getByTestId("net-worth-chart").locator('polyline[data-line-style="dotted"]')).toBeVisible();
    await expect(page.getByTestId("whatif-compare").locator("thead th")).toHaveCount(5);
    await expect(page.getByTestId("whatif-answer")).toContainText("Together, A car and A child");
  });

  test("an old what-if address lands on What-if with it chosen", async ({ page }) => {
    const { child } = await seed(page);
    await page.goto(`/api/scenarios/${child}`);
    await expect(page).toHaveURL(new RegExp(`/api/scenarios\\?compare=${child}$`));
    await expect(page.getByTestId("whatif-group").locator("h2")).toHaveText("A child");
  });

  test("edits a line in place under its row, keeping its account, end month and what-if (#2496)", async ({ page }) => {
    const { car } = await seed(page);
    await page.request.put(`/api/forecast/items/${await lineId(page, car, "Car loan")}`, { data: await lineData(page, car, "Car loan", { account_type: "credit" }) });
    await page.goto(`/api/scenarios?compare=${car}`);

    const row = page.locator('[data-state="what-if-line"]').filter({ hasText: "Car loan" });
    await row.getByRole("button", { name: /Other actions/ }).click();
    await row.getByTestId("plan-edit").click();
    const form = page.getByTestId("forecast-modal");
    await expect(form).toHaveClass(/is-in-place/);
    const placed = await form.evaluate((el) => el.previousElementSibling?.textContent ?? "");
    expect(placed).toContain("Car loan");
    await expect(page.locator("#forecast-end-month")).toHaveValue(monthsAhead(62));

    await page.locator("#forecast-amount").fill("-850");
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/scenarios?compare=")), form.getByRole("button", { name: "Save changes" }).click()]);

    const saved = await lineData(page, car, "Car loan");
    expect(saved).toMatchObject({ amount: -850, account_type: "credit", end_month: monthsAhead(62), scenario_id: car });
    await expect(page.locator('[data-state="what-if-line"]').filter({ hasText: "Car loan" })).toContainText("$850.00");
  });

  test("New what-if ▾ › Blank names and dates it, then shows it chosen", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    await page.getByRole("button", { name: /New what-if/ }).click();
    await page.getByTestId("whatif-new-blank").click();
    const dialog = page.getByTestId("whatif-dialog");
    await expect(dialog.getByRole("heading", { name: "New what-if" })).toBeVisible();
    await dialog.getByLabel("Name *").fill("A move");
    await Promise.all([page.waitForURL(/compare=\d+,\d+$/), dialog.getByRole("button", { name: "Save" }).click()]);
    await expect(page.getByTestId("whatif-group").locator("h2")).toHaveText(["A car", "A move"]);
  });

  test("⋯ Delete takes the what-if away with an Undo that brings it back", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    const group = page.getByTestId("whatif-group");
    await group.getByRole("button", { name: "Other actions for A car" }).click();
    await group.getByTestId("whatif-delete").click();
    await expect(page.getByTestId("undo-notice")).toContainText("Deleted A car.");
    await expect(page.getByTestId("whatif-chip").filter({ hasText: "A car" })).toHaveCount(0);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    const restored = page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name: "A car" }) });
    await expect(restored.locator('[data-state="what-if-line"]')).toHaveCount(2);
  });

  test("Back after a delete shows the page as it was before it", async ({ page }) => {
    const { car, child } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car},${child}`);
    const group = page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name: "A car" }) });
    await group.getByRole("button", { name: "Other actions for A car" }).click();
    await group.getByTestId("whatif-delete").click();
    await expect(page).toHaveURL(new RegExp(`compare=${child}$`));
    await expect(page.getByTestId("whatif-group")).toHaveCount(1);

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}$`));
    await expect(page.getByTestId("whatif-group")).toHaveCount(2);
  });

  test("⋯ Duplicate makes a Trying copy and shows it beside the original", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    const group = page.getByTestId("whatif-group");
    await group.getByRole("button", { name: "Other actions for A car" }).click();
    await group.getByTestId("whatif-duplicate").click();
    await expect(page.getByTestId("whatif-group").locator("h2")).toHaveText(["A car", "A car (copy)"]);
    await expect(page.getByTestId("whatif-state").nth(1)).toHaveText("Trying");
  });

  test("an empty page offers the starters; a starter opens its first line ready for an amount", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/scenarios");
    await expect(page.getByTestId("whatif-starter")).toHaveCount(9);
    // Settled first: a form opened before htmx settles the swap has its classes reset by it (#2564).
    await withHtmxSwap(page, () => page.getByTestId("whatif-starter").first().getByRole("button").click());
    await expect(page.getByTestId("whatif-group")).toHaveCount(1);
    await expect(page.getByTestId("forecast-modal")).toHaveClass(/is-in-place/);
    await expect(page.locator("#forecast-amount")).toBeVisible();
  });
});

test.describe("What-if at 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("shows one what-if against the plan, the split right under the chart, with no sideways scroll", async ({ page }) => {
    const { car, child } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car},${child}&together=1`);

    const chart = (await page.getByTestId("net-worth-chart").boundingBox())!;
    const firstSplit = (await page.getByTestId("whatif-split").first().boundingBox())!;
    expect(firstSplit.y).toBeGreaterThan(chart.y + chart.height - 1);
    expect(firstSplit.y - (chart.y + chart.height)).toBeLessThan(80);
    await expect(page.locator(`.whatif-split[data-col="${car}"]`)).toBeVisible();
    await expect(page.locator(`.whatif-split[data-col="${child}"]`)).toBeHidden();
    await noSidewaysScroll(page);

    await page.getByTestId("whatif-phone-pick").getByRole("button", { name: "A child", exact: true }).click();
    await expect(page.locator(`.whatif-split[data-col="${child}"]`)).toBeVisible();
    await expect(page.locator(`.whatif-split[data-col="${car}"]`)).toBeHidden();
    await expect(page.locator(`.whatif-compare th[data-col="${child}"]`)).toBeVisible();
    await expect(page.locator(`polyline[data-series="${car}"]`)).toBeHidden();
    await noSidewaysScroll(page);
  });
});

async function linesOf(page: Page, scenarioId: number): Promise<Record<string, unknown>[]> {
  const res = await page.request.get(`/api/scenarios/${scenarioId}/items`);
  const body = await res.json();
  return Array.isArray(body) ? body : body.data ?? body.items;
}

async function lineData(page: Page, scenarioId: number, title: string, change: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const line = (await linesOf(page, scenarioId)).find((l) => l.title === title)!;
  return { ...line, ...change };
}

async function lineId(page: Page, scenarioId: number, title: string): Promise<number> {
  return Number((await lineData(page, scenarioId, title)).id);
}
