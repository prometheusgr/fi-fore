import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { accountRowAction } from "./helpers/accounts";

// #2078: an open dialog keeps Tab inside it, skips disabled controls, puts the page behind it out of reach and closes on Escape from anywhere.

const STEPS = 12;

async function focusStaysInside(page: Page, dialog: Locator, key: string): Promise<void> {
  for (let i = 0; i < STEPS; i++) {
    await page.keyboard.press(key);
    const inside = await dialog.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el);
    expect(inside, `${key} press ${i + 1} left the dialog`).toBe(true);
  }
}

async function isInert(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => el.closest("[inert]") !== null);
}

async function openCloseDialog(page: Page): Promise<Locator> {
  await page.goto("/api/accounts");
  await accountRowAction(page, "Old Savings", "Close");
  const dialog = page.getByRole("dialog", { name: "Close account" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("Dialog focus trap (#2078)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    expect((await page.request.post("/api/accounts", { data: { name: "Old Savings", account_type: "cash" } })).ok()).toBe(true);
    await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: "Old Savings", description: "Pay", amount: 900, category: "Income" });
  });

  test("close-account: Tab and Shift+Tab cycle inside, the page behind is inert until it closes", async ({ page }) => {
    const dialog = await openCloseDialog(page);
    expect(await isInert(page.getByTestId("accounts-group-cash"))).toBe(true);
    expect(await isInert(dialog)).toBe(false);

    await focusStaysInside(page, dialog, "Tab");
    await focusStaysInside(page, dialog, "Shift+Tab");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await isInert(page.getByTestId("accounts-group-cash"))).toBe(false);
  });

  test("close-account: Escape closes with focus on non-focusable dialog text", async ({ page }) => {
    const dialog = await openCloseDialog(page);
    await dialog.getByTestId("close-account-name").click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("close-account: Tab skips the submit button while it is disabled", async ({ page }) => {
    const dialog = await openCloseDialog(page);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/accounts/*/close", async (route) => {
      await held;
      await route.abort();
    });
    await dialog.getByRole("button", { name: "Close account" }).click();
    await expect(dialog.getByTestId("close-account-submit")).toBeDisabled();

    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Tab");
    await expect(dialog.getByLabel("Closed on")).toBeFocused();
    release();
  });

  test("cash status: Tab and Shift+Tab cycle inside past a disabled control, the page behind is inert, Escape closes", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await withHtmxSwap(page, () => page.getByTestId("cash-position-section").getByTestId("actual-revenue-open").click());
    const dialog = page.getByRole("dialog", { name: "How it adds up" });
    await expect(dialog.getByTestId("cash-breakdown")).toContainText("Pay");
    await dialog.evaluate((el) => {
      const disabled = document.createElement("button");
      disabled.disabled = true;
      disabled.textContent = "Disabled";
      el.querySelector(".modal-content")?.appendChild(disabled);
    });
    expect(await isInert(page.getByTestId("cash-position-section"))).toBe(true);
    expect(await isInert(dialog)).toBe(false);

    await focusStaysInside(page, dialog, "Tab");
    await focusStaysInside(page, dialog, "Shift+Tab");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await isInert(page.getByTestId("cash-position-section"))).toBe(false);
  });
});
