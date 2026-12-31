import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";
import { openSampleFromSetup } from "./helpers/sample";

// #2581: Month › Wants, Where it goes: the last full month's Wants by category and merchant, following the range.

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

async function openMonth(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await openSampleFromSetup(page);
  expect((await page.request.put("/api/month/range", { form: { range: "12" } })).ok()).toBe(true);
  await gotoAndWaitForHtmxSettle(page, "/api/month");
  await expect(page.getByTestId("month-wants")).toBeVisible();
}

const category = (page: Page, name: string) => page.locator(`[data-testid="month-wants-category"][data-category="${name}"]`);

async function openRestaurants(page: Page) {
  const food = category(page, "Food");
  await food.locator("summary").click();
  return food.locator('[data-testid="month-wants-child"][data-category="Restaurants"]');
}

test.describe("Month › Wants, Where it goes (#2581)", () => {
  test.describe("at 1280 px", () => {
    test.use({ viewport: DESKTOP });

    test("lists last month's Wants largest first, each with its merchants and its change against the range", async ({ page }) => {
      await openMonth(page);
      const card = page.getByTestId("month-wants");
      await expect(card.getByRole("heading", { name: "Wants · Where it goes" })).toBeVisible();
      await expect(page.getByTestId("month-wants-reading")).toContainText(/^Wants in \w+ \d{4} came to \$[\d,]+ across \d+ categories\.$/);
      const restaurants = await openRestaurants(page);
      await expect(restaurants).toContainText("% of Wants");
      await expect(restaurants.getByRole("list", { name: "Restaurants by merchant" }).getByRole("listitem")).toHaveCount(2);
      await expect(restaurants.getByText("Corner Bistro")).toBeVisible();
      await expect(restaurants.getByTestId("month-wants-change")).toContainText(/its average of \$[\d,]+ a month, \w+ to \w+/);
    });

    test("a category opens its charges for the month on Transactions", async ({ page }) => {
      await openMonth(page);
      await (await openRestaurants(page)).getByRole("link", { name: "Restaurants" }).click();
      await expect(page).toHaveURL(/\/api\/transactions\?categoryLeaf=Restaurants&dateFrom=\d{4}-\d{2}-01&dateTo=\d{4}-\d{2}-\d{2}$/);
    });

    test("groups Wants under their parent: Food opens to Restaurants and closes again, from the mouse or the keyboard (#2697)", async ({ page }) => {
      await openMonth(page);
      const group = category(page, "Food");
      const summary = group.locator("summary");
      const restaurants = group.locator('[data-testid="month-wants-child"][data-category="Restaurants"]');
      await expect(summary).toContainText(/Food\s*\$[\d,]+ \d+% of Wants/);
      await expect(restaurants).toBeHidden();
      await summary.click();
      await expect(restaurants).toBeVisible();
      await expect(restaurants.getByText("Corner Bistro")).toBeVisible();
      await summary.click();
      await expect(restaurants).toBeHidden();
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(restaurants).toBeVisible();
      await expect(category(page, "Entertainment").getByTestId("month-wants-child")).toHaveCount(2);
    });

    test("prints every group open, then closes again the ones the reader had closed (#2697)", async ({ page }) => {
      await openMonth(page);
      const food = category(page, "Food");
      const entertainment = category(page, "Entertainment");
      await entertainment.locator("summary").click();
      await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
      await expect(food.getByTestId("month-wants-child")).toHaveCount(1);
      await expect(food.getByTestId("month-wants-child").first()).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await expect(food.getByTestId("month-wants-child").first()).toBeHidden();
      await expect(entertainment.getByTestId("month-wants-child").first()).toBeVisible();
    });

    test("follows the range: 6 months averages over the full months it holds", async ({ page }) => {
      await openMonth(page);
      const change = page.getByTestId("month-wants-change").first();
      const twelve = await change.textContent();
      await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "6 months" }).click());
      await expect(change).toContainText(/a month, \w+ to \w+/);
      await expect(change).not.toHaveText(twelve!);
    });
  });

  test.describe("at 390 px", () => {
    test.use({ viewport: PHONE, hasTouch: true });

    test("reads without side scroll, merchants beside their amounts, category links 44 px tall", async ({ page }) => {
      await openMonth(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.getByTestId("month-wants").scrollIntoViewIfNeeded();
      const restaurants = await openRestaurants(page);
      await restaurants.scrollIntoViewIfNeeded();
      const link = restaurants.getByRole("link", { name: "Restaurants" });
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const card = (await page.getByTestId("month-wants").boundingBox())!;
      for (const item of await restaurants.getByRole("listitem").all()) {
        const box = (await item.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
      }
    });
  });
});
