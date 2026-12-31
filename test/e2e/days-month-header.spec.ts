import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2335, #2374: Days opens with the period row; the chip opens a month picker, the steps name their month.

const THIS_MONTH = getCurrentMonth();
const LAST_MONTH = getPreviousMonth();

function monthName(month: string, style: "long" | "name" = "long"): string {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(year, number - 1, 1);
  return style === "name"
    ? date.toLocaleDateString("en-US", { month: "long" })
    : date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

async function focusStaysInside(page: Page, dialog: Locator, key: string): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press(key);
    const inside = await dialog.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el);
    expect(inside, `${key} press ${i + 1} left the dialog`).toBe(true);
  }
}

async function openPicker(page: Page): Promise<Locator> {
  await withHtmxSwap(page, () => page.getByTestId("days-month-picker-open").click());
  const dialog = page.getByRole("dialog", { name: "Choose a month" });
  await expect(dialog.getByTestId("days-month-option").first()).toBeVisible();
  return dialog;
}

test.describe("Days month header (#2335)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, { date: `${LAST_MONTH}-10`, description: "Last month coffee", amount: -4 });
    await createTransaction(page, { date: `${THIS_MONTH}-01`, description: "This month coffee", amount: -5 });
  });

  test("names this month, steps to last month by name and back", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const header = page.getByTestId("days-month-header");
    await expect(header.getByTestId("days-month-label")).toHaveText(monthName(THIS_MONTH));
    await expect(header.getByTestId("days-month-relative")).toHaveText(/^This month · day \d+ of \d+$/);
    await expect(header.getByTestId("days-month-next")).toHaveAttribute("aria-disabled", "true");
    await expect(header.getByTestId("days-month-disabled-reason")).toHaveText("Latest data");
    await expect(header.getByTestId("days-month-current")).toHaveCount(0);

    const prev = header.getByRole("link", { name: `${monthName(LAST_MONTH, "name")}, previous month` });
    await Promise.all([page.waitForURL(new RegExp(`month=${LAST_MONTH}&tab=cash`)), prev.click()]);
    await expect(header.getByTestId("days-month-relative")).toHaveText("Last month");

    await Promise.all([page.waitForURL(/\/days\?tab=cash$/), header.getByTestId("days-month-current").click()]);
    await expect(header.getByTestId("days-month-relative")).toHaveText(/^This month · /);
  });

  test("the picker lists months with their relative label and review count, and keeps Tab inside", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const opener = page.getByTestId("days-month-picker-open");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Choose a month" });
    const options = dialog.getByTestId("days-month-option");
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toContainText(monthName(THIS_MONTH));
    await expect(options.nth(0)).toContainText("This month");
    await expect(options.nth(0)).toContainText("1 to review");
    await expect(options.nth(1)).toContainText("Last month");
    await expect(options.nth(0)).toHaveAttribute("aria-current", "true");
    await expect(options.nth(0)).toBeFocused();
    expect(await page.getByRole("navigation", { name: "Check-in sections" }).evaluate((el) => el.closest("[inert]") !== null)).toBe(true);

    await focusStaysInside(page, dialog, "Tab");
    await focusStaysInside(page, dialog, "Shift+Tab");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("picking a month keeps the tab", async ({ page }) => {
    await page.goto("/days?tab=categories");
    const dialog = await openPicker(page);
    await Promise.all([
      page.waitForURL(new RegExp(`month=${LAST_MONTH}&tab=categories`)),
      dialog.getByTestId("days-month-option").filter({ hasText: "Last month" }).click(),
    ]);
    await expect(page.getByTestId("days-month-label")).toHaveText(monthName(LAST_MONTH));
    await expect(page.getByTestId("days-tab-categories")).toHaveAttribute("aria-current", "page");
  });

  test("stepping and picking a month keep a narrowed account type filter (#2354)", async ({ page }) => {
    await page.goto("/days?tab=cash&accountTypes=credit");
    const header = page.getByTestId("days-month-header");
    await Promise.all([page.waitForURL(/accountTypes=credit/), header.getByTestId("days-month-prev").click()]);
    await expect(page).toHaveURL(new RegExp(`month=${LAST_MONTH}&tab=cash&accountTypes=credit$`));
    await expect(header.getByTestId("days-month-current")).toHaveAttribute("href", "/days?tab=cash&accountTypes=credit");

    const dialog = await openPicker(page);
    await expect(dialog.getByTestId("days-month-option").first()).toContainText("Nothing to review");
    await Promise.all([
      page.waitForURL(new RegExp(`month=${THIS_MONTH}&tab=cash&accountTypes=credit$`)),
      dialog.getByTestId("days-month-option").first().click(),
    ]);
    await expect(page.getByTestId("days-month-label")).toHaveText(monthName(THIS_MONTH));
  });

  test("Close and the overlay close the picker", async ({ page }) => {
    await page.goto("/days?tab=cash");
    let dialog = await openPicker(page);
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toBeHidden();
    dialog = await openPicker(page);
    await dialog.click({ position: { x: 5, y: 5 } });
    await expect(dialog).toBeHidden();
  });

  for (const width of [390, 320]) {
    test(`at ${width}px the period row fits without sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/days?month=${LAST_MONTH}&tab=cash`);
      const header = page.getByTestId("days-month-header");
      for (const id of ["days-month-picker-open", "days-month-prev", "days-month-next", "days-month-current"]) {
        const box = (await header.getByTestId(id).boundingBox())!;
        expect(box.x + box.width, id).toBeLessThanOrEqual(width);
      }
      // The tabs scroll sideways inside their own strip on phones (#2374), never the page.
      const tabs = (await page.getByRole("navigation", { name: "Check-in sections" }).boundingBox())!;
      expect(tabs.x + tabs.width).toBeLessThanOrEqual(width);
      expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  }
});
