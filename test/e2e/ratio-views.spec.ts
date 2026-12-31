import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2201: the Ratio card's Targets, Scorecard, Gap and Columns views, switched on the page and remembered; underline tabs since #2381.

const SHOP = "E2E-2201-Shop";
const PHONE = { width: 390, height: 844 };
const VIEWS = ["targets", "scorecard", "gap", "columns"] as const;

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Views Cash", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: "Views Cash", description: "Pay", amount: 4000, category: "Income" });
  await createCategory(page, SHOP);
  await createTransaction(page, { date: `${getCurrentMonth()}-02`, account: "Views Cash", description: "Shop", amount: -900, category: SHOP });
  await createForecast(page, { category: SHOP, amount: -1000, frequency: "monthly", account_type: "cash" });
}

async function expectShowing(page: Page, scope: string, view: (typeof VIEWS)[number]) {
  const card = page.getByTestId(scope);
  for (const other of VIEWS) {
    await expect(card.getByTestId(`ratio-panel-${other}`)).toBeVisible({ visible: other === view });
    await expect(card.getByTestId(`ratio-view-${other}`)).toHaveAttribute("aria-selected", String(other === view));
  }
}

async function pick(page: Page, scope: string, label: string) {
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/home/ratio/view") && resp.request().method() === "PUT"),
    page.getByTestId(scope).getByRole("tablist", { name: "Show ratio as" }).getByRole("tab", { name: label, exact: true }).click(),
  ]);
}

test.describe("Ratio card views (#2201)", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("opens on Targets with each bucket's dollars against its target", async ({ page }) => {
    await page.goto("/");

    await expectShowing(page, "home-ratio", "targets");
    const card = page.getByTestId("home-ratio");
    await expect(card.getByTestId("ratio-target-amount-needs")).toBeVisible();
    await expect(card.getByTestId("ratio-target-gap-savings")).toContainText(/\$[\d,]+ (above|under|on) |on target/);
  });

  test("each tab shows its view and hides the rest, with no page load", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-switch")).toBeVisible();
    const ratioLoads: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/home/ratio?") || req.url().endsWith("/api/home/ratio")) ratioLoads.push(req.url());
    });

    await pick(page, "home-ratio", "Scorecard");
    await expectShowing(page, "home-ratio", "scorecard");
    await expect(page.getByTestId("home-ratio").getByRole("columnheader", { name: "vs target" })).toBeVisible();

    await pick(page, "home-ratio", "Gap");
    await expectShowing(page, "home-ratio", "gap");

    await pick(page, "home-ratio", "Columns");
    await expectShowing(page, "home-ratio", "columns");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-columns")).toBeVisible();

    expect(ratioLoads).toEqual([]);
  });

  test("remembers the chosen view on Home and on Days", async ({ page }) => {
    await page.goto("/");
    await pick(page, "home-ratio", "Gap");

    await page.reload();
    await expectShowing(page, "home-ratio", "gap");

    await page.goto(`/days?month=${getCurrentMonth()}&tab=ratio`);
    await expectShowing(page, "days-ratio-card", "gap");
  });

  test("works from the keyboard: arrows move along the tabs, Enter picks (#2381)", async ({ page }) => {
    await page.goto("/");
    const targets = page.getByTestId("home-ratio").getByTestId("ratio-view-targets");
    await targets.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-scorecard")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(targets).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-columns")).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");

    await Promise.all([page.waitForResponse((resp) => resp.url().includes("/api/home/ratio/view")), page.keyboard.press("Enter")]);

    await expectShowing(page, "home-ratio", "scorecard");
  });

  test("opens on the view switch, Columns carrying its own legend (#2254)", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("home-ratio");
    await expect(card.locator(".home-ratio-key")).toHaveCount(0);
    await expect(card.locator(".ratio-cols-legend")).toBeHidden();

    await pick(page, "home-ratio", "Columns");

    await expect(card.locator(".ratio-cols-legend")).toBeVisible();
  });

  test("at phone width every view fits without sideways scroll, tabs 44px tall", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/");
    const card = page.getByTestId("home-ratio");
    await expect(card.getByTestId("ratio-view-switch")).toBeVisible();

    for (const view of VIEWS) {
      const button = card.getByTestId(`ratio-view-${view}`);
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      if (view !== "targets") await pick(page, "home-ratio", (await button.textContent())!.trim());
      await expect(card.getByTestId(`ratio-panel-${view}`)).toBeVisible();
      const wide = await card.evaluate((root) => {
        const limit = root.getBoundingClientRect().right;
        return [...root.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > limit + 1 && el.getClientRects().length).slice(0, 8).map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)}`);
      });
      expect(wide, view).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("at phone width the Scorecard keeps vs target in view and leaves Plan to Targets and Gap", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/");
    await pick(page, "home-ratio", "Scorecard");
    const card = page.getByTestId("home-ratio");

    await expect(card.getByRole("columnheader", { name: "vs target" })).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole("columnheader", { name: "Plan" })).toBeHidden();
  });
});
