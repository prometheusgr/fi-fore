import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2383: a suggested row lines the charge over its plan item and says in chips what matched.
const MONTH = getPreviousMonth();
const LONG =
  "POS DEBIT CITY OF SPRINGFIELD POWER AND WATER UTILITIES ONLINE PAYMENT REF 99-1234-55 SPRINGFIELD IL 62701 ACCOUNT ENDING 4821 THANK YOU";

async function seed(page: Page, description = LONG) {
  const stamp = Date.now();
  await seedOnboardedHousehold(page);
  await page.request.post("/api/accounts", { data: { name: "Rewards Card", account_type: "credit" } });
  await page.request.post("/api/accounts", { data: { name: "Everyday Checking", account_type: "cash" } });
  const media = `E2E-2383-M-${stamp}`;
  const utilities = `E2E-2383-U-${stamp}`;
  for (const c of [media, utilities]) await createCategory(page, c);
  await createForecast(page, { category: media, amount: -15.99, frequency: "once", target_month: MONTH, notes: "Streaming", account_type: "credit" });
  await createTransaction(page, { date: `${MONTH}-09`, description: "Streaming Service", amount: -15.99, category: media, account: "Rewards Card" });
  await createForecast(page, { category: utilities, amount: -160, frequency: "once", target_month: MONTH, notes: "Power and water", account_type: "credit" });
  await createTransaction(page, { date: `${MONTH}-12`, description, amount: -168.31, category: utilities, account: "Everyday Checking" });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  const row = (text: string) => page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: text });
  return { streaming: row("Streaming Service"), power: row(description.slice(-9)) };
}

const cells = (row: Locator) => row.locator(".match-cmp > span");
const box = async (cell: Locator) => (await cell.boundingBox())!;

test.describe("Match suggested: charge over plan (#2383)", () => {
  test("desktop: the plan line sits under the charge, field under field, and chips say what matched", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { streaming, power } = await seed(page);

    const verdict = power.getByRole("list", { name: "Why it matches" });
    await expect(verdict.getByRole("listitem")).toHaveText(["name in part: Power water", "$8.31 more than plan", "Cash, plan says Credit"]);
    await expect(streaming.getByRole("list", { name: "Why it matches" }).getByRole("listitem")).toHaveText([
      "name: Streaming",
      "same amount",
      "Credit, as planned",
      "Suggested",
    ]);

    const c = cells(power);
    await expect(c.nth(1)).toHaveText(LONG);
    await expect(c.nth(5)).toHaveText("Power and water");
    for (const [charge, plan] of [[1, 5], [2, 6]]) {
      expect((await box(c.nth(plan))).x, `column ${charge}`).toBeCloseTo((await box(c.nth(charge))).x, 0);
    }
    const right = async (i: number) => (await box(c.nth(i))).x + (await box(c.nth(i))).width;
    expect(await right(7)).toBeCloseTo(await right(3), 0);
    expect((await box(c.nth(5))).y).toBeGreaterThan((await box(c.nth(1))).y + (await box(c.nth(1))).height - 1);
    expect((await box(c.nth(1))).height, "a three-line description wraps, never cut").toBeGreaterThan(40);
    await expect(power.locator(".txn-row-why")).toHaveCount(0);
    await expect(power.getByRole("button", { name: "Accept" })).toBeVisible();
  });

  test("phone: each field stacks with charge and plan side by side, nothing runs off the screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    const { power } = await seed(page);

    const c = cells(power);
    const fieldName = (i: number) => c.nth(i).evaluate((el) => getComputedStyle(el, "::before").content);
    expect(await fieldName(1)).toContain('"Name"');
    expect(await fieldName(3)).toContain('"Amount"');
    const charge = await box(c.nth(1));
    const plan = await box(c.nth(5));
    expect(plan.y).toBeCloseTo(charge.y, 0);
    expect(plan.x).toBeGreaterThan(charge.x + charge.width - 1);
    expect(plan.x + plan.width).toBeLessThanOrEqual(390);
    await expect(power.getByRole("list", { name: "Why it matches" }).getByRole("listitem")).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("phone: a long single word hyphenates, never splits bare, and stays inside its column (#2410)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    const { power } = await seed(page, "DEBIT SPRINGFIELDMUNICIPALUTILITIESCOMMISSION");

    const name = cells(power).nth(1);
    const style = await name.evaluate((el) => {
      const s = getComputedStyle(el);
      return { wrap: s.overflowWrap, hyphens: s.hyphens };
    });
    expect(style).toEqual({ wrap: "break-word", hyphens: "auto" });
    const b = await box(name);
    expect(b.x + b.width).toBeLessThanOrEqual(320);
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
