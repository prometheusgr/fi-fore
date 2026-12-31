import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1168: the app opens on Home; #2381: answer first, the headline and Days' Cash tiles, one Needs you list, Ratio, Months ahead (#1289).

const RENT = "E2E-1168-Rent";

async function seedHousehold(page: Page) {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createCategory(page, RENT);
  const account = await page.request.post("/api/accounts", { data: { name: "Home Checking", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${month}-01`, account: "Home Checking", description: "Pay", amount: 3000, category: "Income" });
  await createTransaction(page, { date: `${month}-02`, account: "Home Checking", description: "Rent", amount: -1200, category: RENT });
  await createForecast(page, { category: RENT, amount: -1500, frequency: "monthly", account_type: "cash" });
}

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("home-headline-text")).toBeVisible();
  await expect(page.getByTestId("home-ratio-spent")).toBeVisible();
}

const TILES = ["in", "out", "cash"];

function homeTileFigures(page: Page) {
  return Promise.all(TILES.map((name) => page.getByTestId("home-headline-slot").getByTestId(`cash-tile-${name}`).locator(".cash-tile-actual").innerText()));
}

// Days' Cash tiles show the same figures as buttons that open their rows (#2337).
function daysTileFigures(page: Page) {
  return Promise.all(TILES.map((name) => page.getByTestId("cash-position-section").getByTestId(`cash-tile-${name}`).locator(".cash-tile-actual").innerText()));
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone", width: 390, height: 844 },
]) {
  test.describe(`Home at ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test.beforeEach(async ({ page }) => {
      await seedHousehold(page);
    });

    test("the app lands on Home, the first nav item", async ({ page }) => {
      await openApp(page);

      await expect(page).toHaveTitle("Home - fi-fore");
      const nav = page.getByTestId(viewport.width >= 768 ? "nav-bar" : "nav-bottom-bar");
      await expect(nav.locator(".nav-item").first()).toHaveAttribute("data-testid", "nav-item-home");
      await expect(nav.getByTestId("nav-item-home")).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId("cash-tile-cash")).toContainText("$1,800.00");
      await expect(page.getByTestId("home-ratio")).toContainText(/Ratio · \w+ \d{4}/);
      await expect(page.getByTestId("home-ratio-spent")).toHaveText("Spent $1,200.00 of $1,500.00 planned");
    });

    test("opens on one sentence saying how the month is going, then Days' three Cash tiles, each opening Days › Cash (#2381)", async ({ page }) => {
      await openApp(page);

      const month = new Date().toLocaleDateString("en-US", { month: "long" });
      const headline = page.getByTestId("home-headline-slot");
      await expect(page.getByTestId("home-headline-text")).toHaveText(new RegExp(`^${month} (is on plan|has no plan yet|ends below zero|.s money out is .* over plan)$|^Cash covers`));
      await expect(page.getByTestId("home-headline-detail")).toContainText(/^Ends at \$/);
      await expect(headline.locator("a.cash-tile")).toHaveCount(3);
      await expect(headline.locator(".cash-tile-to-come")).toHaveCount(0);
      await expect(headline.getByRole("button")).toHaveCount(0);
      for (const gone of ["home-cash-status", "home-cushion", "home-your-data", "home-next-step"]) await expect(page.getByTestId(gone)).toHaveCount(0);
      await expect(page.getByTestId("home-page").getByText(/^(Credit|Investment)$/)).toHaveCount(0);
      await expect(headline.getByTestId("cash-tiles-definition")).toHaveText(/^Money in and out count cash accounts/);
      const onHome = await homeTileFigures(page);

      await withHtmxSwap(page, () => headline.getByTestId("cash-tile-out").click());
      await expect(page).toHaveURL(/\/days\?tab=cash$/);
      await expect(page.getByTestId("cash-tiles-definition")).toHaveText(/^Money in and out count cash accounts/);
      expect(await daysTileFigures(page)).toEqual(onHome);
    });

    test("says how long since the last check-in under the headline, 'No check-in yet' before the first (J1.5, #2393)", async ({ page }) => {
      await openApp(page);

      const checkIn = page.getByTestId("home-headline-slot").getByTestId("home-last-checkin");
      await expect(checkIn).toHaveText(/^· (No check-in yet|Last check-in (today|yesterday|\d+ days ago))$/);
      await expect(checkIn).toBeVisible();
    });

    test("stacks the headline, Needs you, Ratio and Months ahead, full width, with no side scroll (#2381)", async ({ page }) => {
      await openApp(page);
      await expect(page.getByTestId("home-needs-you")).toBeVisible();

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const boxes = await Promise.all(["home-headline-slot", "home-needs-you", "home-ratio", "home-months-chart"].map(async (id) => (await page.getByTestId(id).boundingBox())!));
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i - 1].y + boxes[i - 1].height).toBeLessThanOrEqual(boxes[i].y);
        expect(Math.abs(boxes[i].width - boxes[0].width)).toBeLessThanOrEqual(1);
      }
      if (viewport.width >= 1024) {
        const tops = await page.getByTestId("home-headline-slot").locator("a.cash-tile").evaluateAll((tiles) => new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top))).size);
        expect(tops).toBe(1);
      }
    });

    test("Ratio's views are underline tabs and Save as image sits in the card's menu (#2381)", async ({ page }) => {
      await openApp(page);

      const card = page.getByTestId("home-ratio");
      const tabs = card.getByRole("tablist", { name: "Show ratio as" });
      await expect(tabs.getByRole("tab")).toHaveText(["Targets", "Scorecard", "Gap", "Columns"]);
      await expect(tabs.getByRole("tab", { name: "Targets" })).toHaveAttribute("aria-selected", "true");
      await expect(card.getByRole("menuitem", { name: "Save as image" })).toBeHidden();

      await card.getByTestId("ratio-menu-toggle").click();
      await card.getByRole("menuitem", { name: "Save as image" }).click();
      await expect(page.getByTestId("ratio-image-modal")).toBeVisible();
      await expect(card.getByTestId("ratio-menu-toggle")).toHaveAttribute("aria-expanded", "false");
    });

    test("Months ahead draws income, spending and net, filling its card (#1289, #1858, #2381)", async ({ page }) => {
      await openApp(page);

      const card = page.getByTestId("home-months-chart");
      await expect(card.getByRole("heading", { level: 3 })).toHaveText("Months ahead");
      await expect(page.getByText("Where am I headed")).toHaveCount(0);
      await expect(card.getByTestId("home-flows-key")).toContainText("Income");
      const canvas = card.getByTestId("home-flows-chart");
      await expect(canvas).toHaveAttribute("data-bound", "true");
      const drawn = await canvas.evaluate((el) => {
        type Drawn = { data: { labels: string[]; datasets: { label: string }[] }; options: { plugins: { legend: { display: boolean } } }; scales: { x: { ticks: { label: string }[] } } };
        const chart = (window as unknown as { Chart: { getChart(e: Element): Drawn } }).Chart.getChart(el)!;
        return { labels: chart.data.labels, ticks: chart.scales.x.ticks.map((t) => t.label), series: chart.data.datasets.map((d) => d.label), legend: chart.options.plugins.legend.display };
      });
      expect(drawn.labels.filter((l) => l === "Now")).toHaveLength(1);
      expect(drawn.ticks).toContain("Now");
      expect(drawn.series.some((l) => /balance/i.test(l))).toBe(false);
      expect(drawn.legend).toBe(false);
      const box = (await canvas.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(220);
      if (viewport.width >= 768) {
        const cardBox = (await card.boundingBox())!;
        const link = (await card.getByTestId("home-months-chart-link").boundingBox())!;
        expect(cardBox.y + cardBox.height - (link.y + link.height)).toBeLessThanOrEqual(24);
      }
      const overflow = await card.evaluate((el) => (el.scrollWidth > el.clientWidth + 1 ? 1 : 0));
      expect(overflow).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await withHtmxSwap(page, () => card.getByTestId("home-months-chart-link").click());
      await expect(page).toHaveURL(/\/api\/month$/);
      await expect(page.getByTestId("month-overview-canvas")).toBeVisible();
    });

    test("Ratio draws a Plan and an Actual column per bucket against its target line (#1774)", async ({ page }) => {
      // Income in the plan too, so Forecast has shares to draw; the rent category's bucket (Wants here) goes over its 30% target.
      await createForecast(page, { category: "Income", amount: 3000, frequency: "monthly", account_type: "cash" });
      await createTransaction(page, { date: `${getCurrentMonth()}-03`, account: "Home Checking", description: "Rent top-up", amount: -2400, category: RENT });
      await page.request.put("/api/home/ratio/view", { data: { view: "columns" } }); // The card opens on Targets (#2201); this checks Columns.
      await openApp(page);

      const card = page.getByTestId("home-ratio");
      await expect(card.locator(".ratio-cols-legend")).toHaveText(/Plan\s*Actual\s*(Still to come\s*)?Target/);
      await expect(card.locator(".home-ratio-key")).toHaveCount(0);
      await expect(card.locator(".ratio-bar-frame, .ratio-bar-pending")).toHaveCount(0);

      for (const key of ["needs", "wants", "savings"]) {
        const group = card.getByTestId(`ratio-group-${key}`);
        await expect(group).toBeVisible();
        await expect(group.getByTestId(`ratio-column-${key}-forecast`)).toBeAttached();
        await expect(group.getByTestId(`ratio-column-${key}-actual`)).toBeAttached();
        await expect(group.getByTestId(`ratio-gap-${key}`)).toContainText("target");
      }
      const forecastBase = (await card.getByTestId("ratio-column-wants-forecast").boundingBox())!;
      const actual = (await card.getByTestId("ratio-column-wants-actual").boundingBox())!;
      const target = (await card.getByTestId("ratio-target-wants").boundingBox())!;
      expect(Math.abs(forecastBase.y + forecastBase.height - (actual.y + actual.height))).toBeLessThanOrEqual(1);
      expect(actual.y).toBeLessThan(target.y - 1);
      await expect(card.getByTestId("ratio-gap-wants")).toContainText("actual +");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test("Ratio's Current links to its breakdown on Months › Mix, opened, parts adding up (#1290)", async ({ page }) => {
      await openApp(page);

      await withHtmxSwap(page, () => page.getByTestId("home-ratio-current-link").click());
      await expect(page).toHaveURL(new RegExp(`/api/month/mix\\?month=${getCurrentMonth()}&breakdown=(current|actual)#ratio-(current|actual)$`));
      await expect(page.getByTestId("month-trends-link")).toBeVisible();
      const opened = page.locator('[data-testid="ratio-breakdown"][open]');
      await expect(opened).toHaveCount(1);
      await expect(opened).toBeInViewport();

      const sums = await opened.getByTestId("ratio-breakdown-bucket").evaluateAll((buckets) => {
        const money = (text: string) => Number(text.replace(/[^0-9.-]/g, ""));
        return buckets.map((bucket) => {
          const head = bucket.querySelector(".ratio-breakdown-head .ratio-breakdown-amount")!.textContent!.split("·")[0];
          const lines = [...bucket.querySelectorAll("ul > li > .ratio-breakdown-amount")].map((el) => money(el.textContent!));
          return { amount: money(head), parts: Math.round(lines.reduce((a, b) => a + b, 0) * 100) / 100 };
        });
      });
      expect(sums.length).toBeGreaterThan(0);
      for (const { amount, parts } of sums) expect(parts).toBe(amount);
    });

    test("spending with no category is named in Mix and left out of the unassigned income Home shows (#1404)", async ({ page }) => {
      await createTransaction(page, { date: `${getCurrentMonth()}-03`, account: "Home Checking", description: "Coffee", amount: -45, category: "Uncategorized" });
      await openApp(page);
      const unassigned = await page.getByTestId("home-ratio").getByTestId("ratio-unassigned-actual").textContent();
      const homeAmount = unassigned!.match(/\$[\d,.]+/)![0];

      await withHtmxSwap(page, () => page.getByTestId("home-ratio-current-link").click());
      const opened = page.locator('[data-testid="ratio-breakdown"][open]');
      await expect(opened.getByTestId("ratio-breakdown-uncategorized")).toHaveText("Uncategorized $45.00 · not in a bucket yet");
      await expect(opened.getByTestId("ratio-breakdown-rest").filter({ hasText: "Income not spent" })).toContainText(homeAmount);
    });

    test("Ratio's Target links to Budget Rules (#1290)", async ({ page }) => {
      await openApp(page);

      await withHtmxSwap(page, () => page.getByTestId("home-ratio-target-link").click());
      await expect(page).toHaveURL(/\/budget-rules\/config$/);
    });
  });
}

// #2381: one Needs you list, one button per row, replacing the next-step banner and Your data.
test.describe("Home Needs you (#2381)", () => {
  test("lists the month's review count and a never-imported account, each with its one button", async ({ page }) => {
    await seedHousehold(page);
    await page.request.post("/api/accounts", { data: { name: "Stale Savings", account_type: "cash" } });
    await openApp(page);

    const list = page.getByTestId("home-needs-you");
    await expect(list.getByRole("heading", { name: "Needs you" })).toBeVisible();
    const review = list.getByTestId("home-needs-you-row").filter({ hasText: /to review in/ });
    await expect(review).toContainText("Check-in › Needs review");
    await expect(review.getByRole("link")).toHaveText("Review");
    const stale = list.getByTestId("home-needs-you-row").filter({ hasText: "Stale Savings: never imported" });
    await expect(stale).toContainText("CSV import");
    await expect(stale.getByTestId("home-needs-you-action")).toHaveText("Import CSV");
    await expect(stale.getByRole("link", { name: "Stale Savings", exact: true })).toHaveAttribute("href", /^\/api\/accounts\/\d+$/);

    await withHtmxSwap(page, () => review.getByRole("link", { name: "Review" }).click());
    await expect(page).toHaveURL(/\/days\?month=\d{4}-\d{2}&tab=review$/);
  });

  test("Import CSV opens Import with the account already answered", async ({ page }) => {
    await seedHousehold(page);
    const created = await page.request.post("/api/accounts", { data: { name: "Stale Savings", account_type: "cash" } });
    const id = String((await created.json()).data.accountId);
    await openApp(page);

    const stale = page.getByTestId("home-needs-you-row").filter({ hasText: "Stale Savings" });
    await withHtmxSwap(page, () => stale.getByRole("link", { name: /Import CSV/ }).click());
    await expect(page.locator('#bank-import-form input[name="accountId"]')).toHaveValue(id);
  });

  test("is not there at all when nothing needs you", async ({ page }) => {
    await seedHousehold(page);
    await page.route("**/api/home/needs-you", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "" }));
    await openApp(page);

    await expect(page.getByTestId("home-needs-you-slot")).toHaveCount(0);
    await expect(page.getByText("Needs you")).toHaveCount(0);
  });
});
