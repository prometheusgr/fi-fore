import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle } from "./helpers/htmx";
import { suggestedRow } from "./helpers/needs-review";

// #1643: the Find Match dialog has its own controller; it binds once and keeps working after htmx swaps.

const MONTH = getCurrentMonth();

async function seedPair(page: Page) {
  const stamp = Date.now();
  const category = `E2E-MDC-${stamp}`;
  await createCategory(page, category);
  const forecast = await createForecast(page, { category, amount: -42, frequency: "monthly", target_month: MONTH, notes: `Lifecycle ${stamp}` });
  await createTransaction(page, { date: `${MONTH}-04`, description: `LIFECYCLE ${stamp}`, amount: -42, category });
  return forecast.id;
}

async function swapTo(page: Page, href: string) {
  await Promise.all([
    page.waitForResponse((resp) => new URL(resp.url()).pathname === href),
    page.locator(`nav a.nav-item[href="${href}"]`).first().click(),
  ]);
  await page.waitForLoadState("networkidle");
}

test.describe("Match dialog controller lifecycle (#1643)", () => {
  test("binds once: after swaps one Confirm posts one match, and Escape closes", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const forecastId = await seedPair(page);

    await gotoAndWaitForHtmxSettle(page, "/days");
    await swapTo(page, "/home");
    await swapTo(page, "/days");
    expect(await page.evaluate(() => typeof (window as unknown as { MatchDialogController?: { init?: unknown } }).MatchDialogController?.init)).toBe("function");

    const row = suggestedRow(page, forecastId);
    const modal = page.getByTestId("match-modal");
    const open = async () => {
      await row.getByTestId("row-other").click();
      await Promise.all([
        page.waitForResponse((resp) => resp.url().includes("/available-matches")),
        row.getByRole("menuitem", { name: "Match plan to another charge" }).click(),
      ]);
    };

    await open();
    await expect(modal).toBeVisible();
    await expect(modal.locator("[onclick], [onchange]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();

    const posts: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/api/reconciliation/data/match")) posts.push(req.url());
    });
    await open();
    await Promise.all([
      page.waitForResponse((resp) => resp.url().endsWith("/api/reconciliation/data/match")),
      modal.getByTestId("match-modal-submit").click(),
    ]);
    await expect(modal).toBeHidden();
    await page.waitForLoadState("networkidle");
    expect(posts).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("the legacy window wrappers still open and close the dialog", async ({ page }) => {
    const forecastId = await seedPair(page);
    await gotoAndWaitForHtmxSettle(page, `/days?month=${MONTH}`);
    const modal = page.getByTestId("match-modal");

    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/available-matches")),
      page.evaluate(([id, month]) => (window as unknown as { openMatchModal(t: string, i: number, m: string): void }).openMatchModal("forecast", id, month), [forecastId, MONTH] as const),
    ]);
    await expect(modal).toBeVisible();
    await page.evaluate(() => (window as unknown as { closeMatchModal(): void }).closeMatchModal());
    await expect(modal).toBeHidden();
  });
});
