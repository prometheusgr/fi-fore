import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";

// #2582: Month's Needs card, Try a change: a preview of a need's starter, kept as a what-if or closed, at 1280 and 390.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthWords(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTH_NAMES[Number(number) - 1]} ${year}`;
}

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createForecast(page, { category: "Paycheck", amount: 5000, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Home Mortgage", amount: -2800, frequency: "monthly", target_month: month, notes: "Home loan" });
  await createForecast(page, { category: "Automotive", amount: -300, frequency: "monthly", target_month: month, notes: "Car loan" });
  await createForecast(page, { category: "Gasoline/Fuel", amount: -150, frequency: "monthly", target_month: month });
  await gotoAndWaitForHtmxSettle(page, "/api/month");
  await expect(page.getByTestId("needs-change")).toBeVisible();
}

async function storedWhatIfs(page: Page): Promise<number> {
  const html = await (await page.request.get("/api/scenarios?compare=")).text();
  return (html.match(/data-testid="whatif-chip"/g) ?? []).length;
}

async function pick(page: Page, name: string): Promise<void> {
  // Settled, so htmx has bound the new amount fields before a test types in them.
  await withHtmxSwap(page, () => page.getByRole("button", { name, exact: true }).click());
  await expect(page.getByTestId("needs-change-form")).toBeVisible();
}

async function enter(page: Page, label: RegExp, amount: string): Promise<void> {
  const field = page.getByLabel(label);
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/month/needs-change?")), field.fill(amount)]);
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}

for (const viewport of [
  { name: "1280", size: { width: 1280, height: 900 }, touch: false },
  { name: "390", size: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(`Month › Needs › Try a change at ${viewport.name}`, () => {
    test.use({ viewport: viewport.size, hasTouch: viewport.touch });

    test("lists the four changes to a need, and a roommate's preview restates Needs as a fact without saving", async ({ page }) => {
      await seed(page);
      const card = page.getByTestId("needs-change");
      await expect(card.getByTestId("needs-change-reading")).toHaveText("Needs 65% of money in, an average month of the plan ahead: 15 points over 50%.");
      const chips = card.getByRole("group", { name: "Try a change" }).getByRole("button");
      await expect(chips).toHaveText(["A roommate", "A cheaper place", "A cheaper car", "Another way to get around"]);
      const before = await storedWhatIfs(page);

      await pick(page, "A roommate");
      await expect(card.getByRole("button", { name: "A roommate" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel(/Rent from a roommate/)).toBeFocused();
      await enter(page, /Rent from a roommate/, "800");
      const fact = page.getByTestId("needs-change-fact");
      await expect(fact).toHaveText(`Needs 65% → 49%, under the 50% standard from ${monthWords(getNextMonth(getCurrentMonth()))}`);
      await expect(page.getByTestId("needs-change-figures").locator(".ratio-bar")).toHaveCount(2);
      await expect(card).not.toContainText(/\b(should|consider|you could)\b/i);
      expect(await storedWhatIfs(page)).toBe(before);
      await noSidewaysScroll(page);
      if (viewport.touch) {
        for (const target of [card.getByRole("button", { name: "A cheaper car" }), page.getByTestId("needs-change-keep"), page.getByTestId("needs-change-close"), page.getByLabel(/Rent from a roommate/)]) {
          const box = await target.boundingBox();
          expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44);
        }
      }
    });

    test("Keep as what-if saves the change and links to it on What-if", async ({ page }) => {
      await seed(page);
      const before = await storedWhatIfs(page);
      await pick(page, "Another way to get around");
      await expect(page.getByTestId("needs-change-stops")).toContainText("Car payment ends $300 a month");
      await enter(page, /Transit or bike/, "90");
      await expect(page.getByTestId("needs-change-fact")).toHaveText("Needs 65% → 58%, 8 points over 50%");
      await Promise.all([page.waitForResponse((r) => r.url().includes("/api/month/needs-change/keep")), page.getByTestId("needs-change-keep").click()]);
      const kept = page.getByTestId("needs-change-kept");
      await expect(kept).toContainText("Kept as a what-if: Another way to get around.");
      await expect(kept).toBeFocused();
      expect(await storedWhatIfs(page)).toBe(before + 1);
      await kept.getByRole("link", { name: /Open it on What-if/ }).click();
      await expect(page).toHaveURL(/\/api\/scenarios\?compare=\d+$/);
      const group = page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name: "Another way to get around" }) });
      await expect(group).toContainText("Transit or bike");
      await noSidewaysScroll(page);
    });

    test("Enter in an amount redraws the figures and keeps nothing", async ({ page }) => {
      await seed(page);
      const before = await storedWhatIfs(page);
      await pick(page, "A roommate");
      const kept: string[] = [];
      page.on("request", (r) => r.url().includes("/needs-change/keep") && kept.push(r.url()));
      await page.getByLabel(/Rent from a roommate/).fill("800");
      await Promise.all([page.waitForResponse((r) => r.url().includes("/api/month/needs-change?")), page.getByLabel(/Rent from a roommate/).press("Enter")]);
      await expect(page.getByTestId("needs-change-fact")).toContainText("Needs 65% → 49%");
      await expect(page.getByTestId("needs-change-form")).toBeVisible();
      expect(kept).toEqual([]);
      expect(await storedWhatIfs(page)).toBe(before);
    });

    test("shows no figures until an amount is entered, and Keep asks for one", async ({ page }) => {
      await seed(page);
      const before = await storedWhatIfs(page);
      await pick(page, "A cheaper place");
      await expect(page.getByTestId("needs-change-fact")).toHaveCount(0);
      await expect(page.getByTestId("needs-change-figures")).toContainText("Enter an amount to see Needs");
      await Promise.all([page.waitForResponse((r) => r.url().includes("/needs-change/keep")), page.getByTestId("needs-change-keep").click()]);
      await expect(page.getByTestId("needs-change-alert")).toContainText("Enter an amount");
      expect(await storedWhatIfs(page)).toBe(before);
      await enter(page, /Home cost at the new place/, "2200");
      await expect(page.getByTestId("needs-change-alert")).toBeEmpty();
      await expect(page.getByTestId("needs-change-fact")).toHaveText(/^Needs 65% → 53%/);
    });

    test("reads only the amounts typed: a blank new cost leaves the cost it replaces as it is (#2606)", async ({ page }) => {
      await seed(page);
      await pick(page, "A cheaper car");
      await enter(page, /New car payment/, "250");
      await expect(page.getByTestId("needs-change-fact")).toHaveText("Needs 65% → 64%, 14 points over 50%");
    });

    test("Close drops the preview and leaves no what-if behind", async ({ page }) => {
      await seed(page);
      const before = await storedWhatIfs(page);
      await pick(page, "A cheaper place");
      await enter(page, /Home cost at the new place/, "2200");
      await page.getByTestId("needs-change-close").click();
      await expect(page.getByTestId("needs-change-form")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "A cheaper place" })).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByRole("button", { name: "A cheaper place" })).toBeFocused();
      expect(await storedWhatIfs(page)).toBe(before);
    });
  });
}
