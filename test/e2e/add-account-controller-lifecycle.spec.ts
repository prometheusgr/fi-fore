import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";

// #1294: Add account's disclosure binds once per swap-in on Accounts; Import names a new account on its Accounts step (#2473).

function toggleOf(page: Page) {
  return page.getByRole("button", { name: "Add account" });
}

async function swapIn(page: Page, url: string): Promise<void> {
  await withHtmxSwap(page, () =>
    page.evaluate((target) => (window as unknown as AppWindow).htmx.ajax("GET", target, { target: "#main", swap: "innerHTML" }), url),
  );
  await expect(toggleOf(page)).toBeVisible();
}

async function expectOneClickOpensAndOneCloses(page: Page): Promise<void> {
  const panel = page.getByTestId("add-account-panel");
  await toggleOf(page).click();
  await expect(toggleOf(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toBeVisible();
  await toggleOf(page).click();
  await expect(toggleOf(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toBeHidden();
}

for (const url of ["/api/accounts"]) {
  test.describe(`Add account controller lifecycle on ${url} (#1294)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(url);
      await expect(toggleOf(page)).toBeVisible();
    });

    test("starts closed, with no inline handlers", async ({ page }) => {
      await expect(toggleOf(page)).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("add-account-panel")).toBeHidden();
      await expect(page.getByTestId("add-account").locator("[onclick], [onchange], [oninput], [onsubmit]")).toHaveCount(0);
    });

    test("one click opens and one closes, on first load and after HTMX swaps", async ({ page }) => {
      await expectOneClickOpensAndOneCloses(page);
      for (let pass = 0; pass < 2; pass += 1) {
        await swapIn(page, url);
        await expectOneClickOpensAndOneCloses(page);
      }
    });

    test("Escape closes the panel and returns focus to Add account", async ({ page }) => {
      await toggleOf(page).click();
      await page.getByTestId("add-account-simplefin").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("add-account-panel")).toBeHidden();
      await expect(toggleOf(page)).toBeFocused();
    });

    test("a click outside closes the panel", async ({ page }) => {
      await toggleOf(page).click();
      await page.getByRole("heading", { level: 1 }).click();
      await expect(page.getByTestId("add-account-panel")).toBeHidden();
      await expect(toggleOf(page)).toHaveAttribute("aria-expanded", "false");
    });
  });
}
