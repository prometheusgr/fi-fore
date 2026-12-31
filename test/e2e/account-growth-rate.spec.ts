import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { getPreviousMonth } from "./helpers/test-data";

// #2580: a cash or investment account's growth rate edits in place on its page; blank grows at the default, said as such.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function createAccount(page: Page, name: string, account_type: string): Promise<number> {
  const response = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.accountId;
}

async function seedBrokerage(page: Page): Promise<number> {
  const id = await createAccount(page, "Brokerage", "investment");
  const response = await page.request.post("/api/transactions", {
    data: { date: `${getPreviousMonth()}-02`, account: "Brokerage", description: "DEPOSIT", amount: 50000 },
  });
  expect(response.ok()).toBeTruthy();
  return id;
}

async function openPage(page: Page, id: number) {
  await page.goto(`/api/accounts/${id}`);
  await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
}

function growth(page: Page) {
  return page.getByTestId("account-growth");
}

async function saveRate(page: Page, id: number, value: string) {
  const field = growth(page).getByLabel("Grows");
  if (!(await field.isVisible())) await growth(page).getByRole("button", { name: /^Grows/ }).click();
  await field.fill(value);
  await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), growth(page).getByRole("button", { name: "Save" }).click()]);
}

test.describe("Account growth rate at 1280 (#2580)", () => {
  test.use({ viewport: DESKTOP });

  test("an investment account grows at the default until it has its own rate, and blank hands it back", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);

    const show = growth(page).getByRole("button", { name: /^Grows/ });
    await expect(show).toHaveText(/Grows 7% a year, the default/);

    await show.click();
    await expect(show).toBeHidden();
    await expect(growth(page).getByLabel("Grows")).toBeFocused();
    await expect(growth(page)).toContainText("Leave it blank for the default for investment accounts, 7% a year.");

    await saveRate(page, id, "6.5");
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).toHaveText(/Grows 6\.5% a year/);
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).not.toContainText("default");
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).toBeFocused();

    await saveRate(page, id, "");
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).toHaveText(/Grows 7% a year, the default/);
  });

  test("Escape and Cancel close the field and return focus to the rate", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    const show = growth(page).getByRole("button", { name: /^Grows/ });

    await show.click();
    await page.keyboard.press("Escape");
    await expect(growth(page).getByLabel("Grows")).toBeHidden();
    await expect(show).toBeFocused();

    await show.click();
    await growth(page).getByRole("button", { name: "Cancel" }).click();
    await expect(show).toBeFocused();
    await expect(show).toHaveAttribute("aria-expanded", "false");
  });

  test("a refused rate shows the reason in place and keeps the field open", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    await growth(page).getByRole("button", { name: /^Grows/ }).click();
    await growth(page).getByLabel("Grows").fill("25");
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}/growth-rate`)),
      growth(page).getByRole("button", { name: "Save" }).click(),
    ]);
    await expect(growth(page).getByRole("alert")).toContainText("0 to 20% a year");
    await expect(growth(page).getByLabel("Grows")).toBeFocused();
  });

  test("text the number field can't read says why and keeps the rate (#2616)", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    await saveRate(page, id, "6.5");
    await growth(page).getByRole("button", { name: /^Grows/ }).click();
    await growth(page).getByLabel("Grows").fill("");
    await growth(page).getByLabel("Grows").pressSequentially("1e");
    await growth(page).getByRole("button", { name: "Save" }).click();
    await expect(growth(page).getByRole("alert")).toContainText("Type the rate as a number");
    await expect(growth(page).getByLabel("Grows")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).toHaveText(/Grows 6\.5% a year/);
    await expect(growth(page).getByRole("button", { name: /^Grows/ })).not.toContainText("default");
  });

  test("Year reads its chips as defaults and names the account with its own rate, linked to its page", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    await saveRate(page, id, "6.5");

    await page.goto("/years");
    await expect(page.getByTestId("year-chip-investment_growth_rate")).toContainText("Investments by default 7%");
    await expect(page.getByTestId("year-chip-savings_interest_rate")).toContainText("Cash by default");
    const own = page.getByTestId("year-own-rates");
    await expect(own).toHaveText("Own rates: Brokerage 6.5%");
    await Promise.all([page.waitForURL(`**/api/accounts/${id}`), own.getByRole("link", { name: "Brokerage" }).click()]);
    await expect(growth(page)).toContainText("6.5% a year");
  });

  test("a card has no growth rate", async ({ page }) => {
    const id = await createAccount(page, "Visa", "credit");
    await openPage(page, id);
    await expect(growth(page)).toHaveCount(0);
  });
});

test.describe("Account growth rate on a phone (#2580)", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("the rate and its field fit 390 px, targets 44 px tall", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    const show = growth(page).getByRole("button", { name: /^Grows/ });
    expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await show.click();
    for (const name of ["Save", "Cancel"]) expect((await growth(page).getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
  });

  test("the unreadable-rate alert fits 390 px (#2616)", async ({ page }) => {
    const id = await seedBrokerage(page);
    await openPage(page, id);
    await growth(page).getByRole("button", { name: /^Grows/ }).click();
    await growth(page).getByLabel("Grows").fill("");
    await growth(page).getByLabel("Grows").pressSequentially("1e");
    await growth(page).getByRole("button", { name: "Save" }).click();
    await expect(growth(page).getByRole("alert")).toBeVisible();
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
  });
});
