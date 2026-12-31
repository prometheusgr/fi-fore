import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { reviewGroup } from "./helpers/needs-review";

/**
 * #506: Needs Review badges the strong top matches as Suggested; one
 * Accept all links them and offers Undo, which returns exactly those rows.
 */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';

test.describe("Needs Review - accept all suggested matches", () => {
  async function seed(page: Page) {
    const stamp = Date.now();
    const plans: { category: string; forecastId: number; transactionId: number }[] = [];
    for (const [label, amount, description, charged] of [
      ["Stream", -15.99, `Streamflix ${stamp}`, -15.99],
      ["Music", -9.99, `Tunebox ${stamp}`, -9.99],
      ["Gym", -50, `Gym plan ${stamp}`, -50],
    ] as const) {
      const category = `E2E-ACCEPT-${label}-${stamp}`;
      await createCategory(page, category);
      const forecast = await createForecast(page, {
        category,
        amount,
        frequency: "once",
        target_month: MONTH,
        notes: description,
      });
      // The gym charge's description differs, so it stays a two-star match the row confirms itself.
      const transaction = await createTransaction(page, {
        date: `${MONTH}-05`,
        description: label === "Gym" ? `Fitness club ${stamp}` : description,
        amount: charged,
        category,
      });
      plans.push({ category, forecastId: forecast.id, transactionId: transaction.id });
    }
    return plans;
  }

  async function open(page: Page) {
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
  }

  // A plan line with a suggested match sits on its charge's row, behind that row's Accept (#2338).
  const forecastRow = (page: Page, forecastId: number) =>
    page.locator(`#needs-review-section :is(.forecast-checkbox, .btn-confirm-inline)[data-forecast-id="${forecastId}"]`);

  const acceptAll = (page: Page) =>
    Promise.all([
      page.waitForResponse((r) => r.url().includes("/accept-suggestions") && r.request().method() === "POST"),
      page.getByTestId("accept-suggested-matches").click(),
    ]);

  test("Accept all links the Suggested rows and Undo returns exactly them", async ({ page }) => {
    const [stream, music, gym] = await seed(page);
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await open(page);

    await expect(page.getByTestId("suggested-badge")).toHaveCount(2);
    const button = reviewGroup(page, "suggested").getByTestId("review-group-actions").getByTestId("accept-suggested-matches");
    await expect(button).toHaveText("Accept all (2)");
    await expect(page.locator(".needs-review-actions-bar").getByTestId("accept-suggested-matches")).toHaveCount(0);
    await page.evaluate(() => {
      const w = window as unknown as { balanceEvents: number };
      w.balanceEvents = 0;
      document.body.addEventListener("fifore:balances-changed", () => (w.balanceEvents += 1));
    });
    const balanceEvents = () => page.evaluate(() => (window as unknown as { balanceEvents: number }).balanceEvents);

    await acceptAll(page);
    await expect.poll(balanceEvents).toBe(1);
    await expect(page.locator("#needs-review-section .section-title")).toContainText("(1 items)");

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Linked 2 suggested matches");
    await expect(forecastRow(page, stream.forecastId)).toHaveCount(0);
    await expect(forecastRow(page, music.forecastId)).toHaveCount(0);
    await expect(forecastRow(page, gym.forecastId)).toHaveCount(1);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/undo-accept-suggestions")),
      notice.getByRole("button", { name: "Undo" }).click(),
    ]);

    await expect(forecastRow(page, stream.forecastId)).toHaveCount(1);
    await expect(forecastRow(page, music.forecastId)).toHaveCount(1);
    await expect(forecastRow(page, gym.forecastId)).toHaveCount(1);
    await expect(page.getByTestId("suggested-badge")).toHaveCount(2);
    await expect(notice).toHaveCount(0);
    await expect(page.locator("#needs-review-section .section-title")).toContainText("(3 items)");
    await expect.poll(balanceEvents).toBe(2);
  });

  test("an accepted match still unlinks with its row's Unmatch", async ({ page }) => {
    const [stream] = await seed(page);
    await open(page);
    await acceptAll(page);
    await expect(forecastRow(page, stream.forecastId)).toHaveCount(0);
    await withHtmxSwap(page, () => page.getByTestId("days-tab-categories").click());

    const categoryRow = page
      .locator(`${VIEW} [data-testid="category-row"]`)
      .filter({ hasText: stream.category });
    await categoryRow.getByTestId("category-toggle").click();
    const id = await categoryRow.getAttribute("data-category-id");
    page.once("dialog", (d) => d.accept());
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-view/")),
      page
        .locator(`${VIEW} [data-testid="category-detail"][data-category-id="${id}"]`)
        .locator('[data-status="matched"] [data-action="remove-match"]')
        .click(),
    ]);

    await withHtmxSwap(page, () => page.getByTestId("days-tab-review").click());
    await expect(forecastRow(page, stream.forecastId)).toHaveCount(1);
  });

  test("says so when a stale page has nothing left to link", async ({ page }) => {
    const [stream, music] = await seed(page);
    await open(page);
    for (const plan of [stream, music]) {
      await createMatch(page, { forecastItemId: plan.forecastId, transactionId: plan.transactionId });
    }

    await acceptAll(page);

    await expect(page.getByTestId("needs-review-error")).toContainText("Nothing linked");
    await expect(page.getByTestId("undo-notice")).toHaveCount(0);
  });

  test("sends one request per click after the section re-renders", async ({ page }) => {
    await seed(page);
    await open(page);
    let posts = 0;
    page.on("request", (r) => {
      if (r.url().includes("/accept-suggestions") && r.method() === "POST") posts += 1;
    });

    await acceptAll(page);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/undo-accept-suggestions")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(page.getByTestId("suggested-badge")).toHaveCount(2);
    await acceptAll(page);

    await expect(page.getByTestId("undo-notice")).toContainText("Linked 2 suggested matches");
    expect(posts).toBe(2);
  });
});
