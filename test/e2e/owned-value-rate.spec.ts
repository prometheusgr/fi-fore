import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2611: each owned thing changes in value at its own rate or its kind's default, edited in place on Accounts; Year compounds it and names it.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

function thisMonth(): string {
  const day = new Date();
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
}

async function seed(page: Page): Promise<{ home: number; car: number }> {
  await seedOnboardedHousehold(page);
  expect((await page.request.post("/api/accounts", { data: { name: "Rate Checking", account_type: "cash" } })).ok()).toBeTruthy();
  await createForecast(page, { category: "E2E-SALARY", amount: 4000, frequency: "monthly", target_month: getCurrentMonth() });
  const add = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/owned-assets", { data: { value_month: thisMonth(), loan_account_id: "", ...data } });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).data.id as number;
  };
  return { home: await add({ kind: "home", name: "Our home", value: "400000" }), car: await add({ kind: "car", name: "Hatchback", value: "20000" }) };
}

async function openAccounts(page: Page) {
  await page.goto("/api/accounts");
  await expect(page.getByTestId("accounts-page")).toHaveAttribute("data-bound", "true");
}

const rateOf = (page: Page, id: number) => page.getByTestId(`owned-rate-${id}`);
const showOf = (page: Page, id: number) => rateOf(page, id).getByRole("button", { name: /^(Grows|Loses|Holds)/ });

async function saveRate(page: Page, id: number, value: string) {
  const field = rateOf(page, id).getByLabel("Gains or loses");
  if (!(await field.isVisible())) await showOf(page, id).click();
  await field.fill(value);
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), rateOf(page, id).getByRole("button", { name: "Save" }).click()]);
}

test.describe("An owned thing's rate at 1280 (#2611)", () => {
  test.use({ viewport: DESKTOP });

  test("a home grows and a car loses at the default; a rate of its own saves in place and blank hands it back", async ({ page }) => {
    const { home, car } = await seed(page);
    await openAccounts(page);
    await expect(showOf(page, home)).toHaveText(/Grows 3% a year, the default/);
    await expect(showOf(page, car)).toHaveText(/Loses 15% a year, the default/);

    await showOf(page, car).click();
    await expect(showOf(page, car)).toBeHidden();
    await expect(rateOf(page, car).getByLabel("Gains or loses")).toBeFocused();
    await expect(rateOf(page, car)).toContainText("Leave it blank for the default for cars, \u221215% a year.");

    await saveRate(page, car, "-8");
    await expect(showOf(page, car)).toHaveText(/Loses 8% a year/);
    await expect(showOf(page, car)).not.toContainText("default");
    await expect(showOf(page, car)).toBeFocused();
    await expect(page.getByTestId(`owned-value-${car}`)).toHaveText("$20,000");

    await saveRate(page, car, "");
    await expect(showOf(page, car)).toHaveText(/Loses 15% a year, the default/);
  });

  test("Escape and Cancel close the field and return focus; a refused rate says why in place", async ({ page }) => {
    const { car } = await seed(page);
    await openAccounts(page);
    await showOf(page, car).click();
    await page.keyboard.press("Escape");
    await expect(rateOf(page, car).getByLabel("Gains or loses")).toBeHidden();
    await expect(showOf(page, car)).toBeFocused();

    await showOf(page, car).click();
    await rateOf(page, car).getByRole("button", { name: "Cancel" }).click();
    await expect(showOf(page, car)).toBeFocused();
    await expect(showOf(page, car)).toHaveAttribute("aria-expanded", "false");

    await saveRate(page, car, "-8");
    await showOf(page, car).click();
    await rateOf(page, car).getByLabel("Gains or loses").pressSequentially("1e");
    await rateOf(page, car).getByRole("button", { name: "Save" }).click();
    await expect(rateOf(page, car).getByRole("alert")).toContainText("Type the rate as a number");
    await expect(rateOf(page, car).getByLabel("Gains or loses")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(showOf(page, car)).toHaveText(/Loses 8% a year/);
    await expect(showOf(page, car)).not.toContainText("default");

    await showOf(page, car).click();
    await rateOf(page, car).getByLabel("Gains or loses").fill("-60");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/owned-assets/${car}/growth-rate`)), rateOf(page, car).getByRole("button", { name: "Save" }).click()]);
    await expect(rateOf(page, car).getByRole("alert")).toContainText("-50 to 20% a year");
    await expect(rateOf(page, car).getByLabel("Gains or loses")).toBeFocused();
  });

  test("Year rises with the home, falls with the car, shows the defaults and links the thing with its own rate to its rate", async ({ page }) => {
    const { car } = await seed(page);
    await openAccounts(page);
    await saveRate(page, car, "-8");

    await page.goto("/years");
    await expect(page.getByTestId("year-chip-home_value_rate")).toContainText("Homes by default +3%");
    await expect(page.getByTestId("year-chip-car_value_rate")).toContainText("Cars by default \u221215%");
    await expect(page.getByTestId("year-chip-other_value_rate")).toHaveCount(0);
    const lines = page.getByTestId("years-owned");
    await expect(lines.filter({ hasText: "Our home" })).toContainText("+3% a year, the default");
    await expect(lines.filter({ hasText: "Hatchback" })).toContainText("\u22128% a year");

    const own = page.getByTestId("year-own-rates");
    await expect(own).toHaveText("Own rates: Hatchback \u22128%");
    await Promise.all([page.waitForURL("**/api/accounts"), own.getByRole("link", { name: "Hatchback" }).click()]);
    await expect(rateOf(page, car).getByLabel("Gains or loses")).toBeFocused();
  });

  test("a default saved on its Year chip moves every car without a rate of its own", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto("/years");
    const chip = page.getByTestId("year-chip-car_value_rate");
    await chip.getByRole("button", { name: /Cars by default/ }).click();
    await chip.getByLabel("Cars gain or lose a year, by default").fill("-20");
    await Promise.all([page.waitForResponse((r) => r.url().includes("/years/assumption")), chip.getByRole("button", { name: "Save" }).click()]);
    await expect(page.getByTestId("year-chip-car_value_rate")).toContainText("Cars by default \u221220%");

    await openAccounts(page);
    await expect(showOf(page, car)).toHaveText(/Loses 20% a year, the default/);
    await page.request.put("/years/assumption", { form: { key: "car_value_rate", value: "-15" } });
  });
});

test.describe("An owned thing's rate on a phone (#2611)", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("the rate and its field fit 390 px, targets 44 px tall", async ({ page }) => {
    const { car } = await seed(page);
    await openAccounts(page);
    const show = showOf(page, car);
    expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await show.tap();
    for (const name of ["Save", "Cancel"]) expect((await rateOf(page, car).getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await rateOf(page, car).getByLabel("Gains or loses").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);

    await page.goto("/years");
    const chip = page.getByTestId("year-chip-car_value_rate").getByRole("button", { name: /Cars by default/ });
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const yearWidths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(yearWidths[0]).toBeLessThanOrEqual(yearWidths[1]);
  });
});
