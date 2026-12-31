import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { planRow, planRowAction, shortMonthLabel } from "./helpers/planItems";
import { createForecast, getCurrentMonth, getNextMonth, getPreviousMonth } from "./helpers/test-data";

// Plan items' ⋯ (#2463): Skip, Change from and End after for the period row's month, each in one step and ending on the Undo notice.

const month = getCurrentMonth();
const mon = shortMonthLabel(month);

async function rent(page: Parameters<typeof createForecast>[0]) {
  await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: getPreviousMonth(month), notes: "Rent" });
}

async function undo(page: Parameters<typeof createForecast>[0]) {
  await withHtmxSwap(page, () => page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click());
}

for (const width of [1280, 390]) {
  test.describe(`Plan items row actions at ${width} (#2463)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("Skip takes the month out of the line, and Undo puts it back", async ({ page }) => {
      await rent(page);
      await page.goto("/api/forecasts");

      await withHtmxSwap(page, () => planRowAction(page, "Skip", "Rent"));

      await expect(page.getByTestId("undo-notice")).toContainText(`Skipped Rent in ${mon}.`);
      await expect(page.getByTestId("undo-notice").getByRole("button", { name: "Undo" })).toBeFocused();
      await expect(page.getByTestId("plan-answer")).not.toContainText("$1,500");
      await expect(planRow(page, "Rent").getByTestId("plan-row-tag")).toHaveText(`Skipped in ${mon}`);

      await undo(page);
      await expect(planRow(page, "Rent").getByTestId("plan-row-tag")).toHaveText("Not seen yet");
    });

    test("Change from sets a new amount from the month, says what earlier months keep, and Undo puts it back", async ({ page }) => {
      await rent(page);
      await page.goto("/api/forecasts");

      await planRowAction(page, "Change from", "Rent");
      const dialog = page.getByRole("dialog", { name: `Change Rent from ${mon}` });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId("plan-change-from-hint")).toHaveText(`Months before ${mon} keep -$1,500.00.`);
      await expect(dialog.getByLabel("New amount")).toBeFocused();
      await dialog.getByLabel("New amount").fill("-1600");
      await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Save" }).click());

      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("undo-notice")).toContainText(`Rent is -$1,600.00 from ${mon}.`);
      const live = page.locator('[data-testid="txn-row"][data-state="not-seen"]').filter({ hasText: "Rent" });
      await expect(live).toContainText("-$1,600.00");
      await expect(live.getByTestId("plan-was")).toHaveText(`was -$1,500.00 until ${shortMonthLabel(getPreviousMonth(month))}`);
      await expect(page.locator('[data-testid="txn-row"][data-forecast-id]').filter({ hasText: "Rent" })).toHaveCount(1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      await undo(page);
      await expect(live).toContainText("-$1,500.00");
      await expect(page.locator('[data-testid="txn-row"][data-forecast-id]').filter({ hasText: "Rent" })).toHaveCount(1);
    });

    test("End after ends the line on the month, and Undo takes the end back off", async ({ page }) => {
      await rent(page);
      await page.goto("/api/forecasts");

      await withHtmxSwap(page, () => planRowAction(page, "End after", "Rent"));

      await expect(page.getByTestId("undo-notice")).toContainText(`Rent ends after ${mon}.`);
      await expect(planRow(page, "Rent").locator('[data-fact="frequency"]')).toContainText(`Monthly · until ${mon}`);
      const often = planRow(page, "Rent").locator('[data-fact="frequency"] .txn-row-value');
      expect(await often.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

      await undo(page);
      await expect(planRow(page, "Rent").locator('[data-fact="frequency"]')).not.toContainText("until");
    });
  });
}

test.describe("Change from dialog", () => {
  test("Escape and Cancel close it with nothing saved, focus back on ⋯", async ({ page }) => {
    await rent(page);
    await page.goto("/api/forecasts?show=not-seen");

    await planRowAction(page, "Change from", "Rent");
    const dialog = page.getByRole("dialog", { name: `Change Rent from ${mon}` });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(planRow(page, "Rent").getByRole("button", { name: "Other actions for Rent" })).toBeFocused();

    await planRowAction(page, "Change from", "Rent");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(planRow(page, "Rent")).toContainText("-$1,500.00");
  });

  test("on a line that starts later, says the whole line takes the new amount", async ({ page }) => {
    const next = getNextMonth(month);
    await createForecast(page, { category: "Gym", amount: -40, frequency: "monthly", target_month: next, notes: "Gym" });
    await page.goto("/api/forecasts");

    await planRowAction(page, "Change from", "Gym");
    const dialog = page.getByRole("dialog", { name: `Change Gym from ${mon}` });
    await expect(dialog.getByTestId("plan-change-from-hint")).toHaveText(`It starts in ${shortMonthLabel(next)}, so the whole line takes the new amount.`);
  });
});
