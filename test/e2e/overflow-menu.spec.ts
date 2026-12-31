import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2394: every overflow menu (Home's Ratio card, Needs Review's Other) opens, closes and moves focus the same way, from public/overflow-menu.js.

interface MenuCase {
  name: string;
  open: (page: Page) => Promise<{ scope: Locator; toggle: Locator; firstItem: string; secondItem: string }>;
}

async function openHome(page: Page) {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Menu Cash", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: "Menu Cash", description: "Pay", amount: 2000, category: "Income" });
  await createCategory(page, "E2E-2394-Shop");
  await createTransaction(page, { date: `${getCurrentMonth()}-02`, account: "Menu Cash", description: "Shop", amount: -500, category: "E2E-2394-Shop" });
  await createForecast(page, { category: "E2E-2394-Shop", amount: -600, frequency: "monthly", account_type: "cash" });
  await page.goto("/");
  const scope = page.getByTestId("home-ratio");
  const toggle = scope.getByTestId("ratio-menu-toggle");
  await expect(toggle).toBeVisible();
  return { scope, toggle, firstItem: "Save as image", secondItem: "" };
}

async function openNeedsReview(page: Page) {
  const month = getPreviousMonth();
  const category = `E2E-2394-${Date.now()}`;
  await createCategory(page, category);
  await createTransaction(page, { date: `${month}-03`, description: "Unrelated 2394", amount: -7 });
  await createForecast(page, { category, amount: -80, frequency: "monthly", target_month: month, notes: "Plan 2394" });
  await page.goto(`/days?month=${month}&tab=review`);
  await page.waitForLoadState("networkidle");
  const scope = page.getByTestId("review-group-plan-items").getByTestId("txn-row").filter({ hasText: "Plan 2394" });
  return { scope, toggle: scope.getByTestId("row-other"), firstItem: "Delay", secondItem: "Cancel" };
}

const cases: MenuCase[] = [
  { name: "Home Ratio card menu", open: openHome },
  { name: "Needs Review Other menu", open: openNeedsReview },
];

for (const { name, open } of cases) {
  test.describe(`One overflow menu: ${name} (#2394)`, () => {
    test("a button with aria-haspopup and aria-expanded; opening focuses the first item", async ({ page }) => {
      const { scope, toggle, firstItem } = await open(page);

      await expect(toggle).toHaveAttribute("aria-haspopup", "menu");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(scope.getByRole("menu")).toBeHidden();
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(scope.getByRole("menu")).toBeVisible();
      await expect(scope.getByRole("menuitem", { name: firstItem })).toBeFocused();
    });

    test("arrows move between items and wrap", async ({ page }) => {
      const { scope, toggle, firstItem, secondItem } = await open(page);

      await toggle.click();
      const items = scope.getByRole("menuitem");
      const count = await items.count();
      await page.keyboard.press("ArrowDown");
      if (count > 1) await expect(scope.getByRole("menuitem", { name: secondItem })).toBeFocused();
      else await expect(scope.getByRole("menuitem", { name: firstItem })).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(scope.getByRole("menuitem", { name: firstItem })).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(items.nth(count - 1)).toBeFocused();
    });

    test("Escape closes the menu and returns focus to the button", async ({ page }) => {
      const { scope, toggle } = await open(page);

      await toggle.click();
      await expect(scope.getByRole("menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(scope.getByRole("menu")).toBeHidden();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toBeFocused();
    });

    test("a click outside closes it; the button toggles it", async ({ page }) => {
      const { scope, toggle } = await open(page);

      await toggle.click();
      await expect(scope.getByRole("menu")).toBeVisible();
      await page.mouse.click(2, 2);
      await expect(scope.getByRole("menu")).toBeHidden();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await toggle.click();
      await expect(scope.getByRole("menu")).toBeHidden();
    });

    test("items are 44px tall on a phone", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const { scope, toggle } = await open(page);

      await toggle.click();
      const items = scope.getByRole("menuitem");
      for (let i = 0; i < (await items.count()); i++) {
        const box = await items.nth(i).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      const toggleBox = await toggle.boundingBox();
      expect(toggleBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    });
  });
}

test.describe("Overflow menu script loads once (#2408)", () => {
  test("navigating Home, Days and Home by htmx logs no page or console error and the menu still opens", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    const { toggle, scope } = await openHome(page);

    const nav = page.getByTestId("nav-bar");
    await nav.getByTestId("nav-item-days").click();
    await expect(page.getByTestId("days-home-link")).toBeVisible();
    await nav.getByTestId("nav-item-home").click();
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(scope.getByRole("menu")).toBeVisible();

    expect(errors).toEqual([]);
  });
});
