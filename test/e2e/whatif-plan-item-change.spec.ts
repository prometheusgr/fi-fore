import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createForecast, getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2748: A plan item changes… on a what-if card stops a plan item, or changes its amount, with lines set against the plan.

const ROOT = '[data-controller="whatif"]';

async function seed(page: Page): Promise<number> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createForecast(page, { category: "Paycheck", amount: 5700, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month });
  const res = await page.request.post("/api/scenarios", { data: { name: "A roommate", start_month: getNextMonth(month), items: [] } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

async function lines(page: Page, id: number): Promise<Array<{ title: string; amount: number; category: string }>> {
  return (await (await page.request.get(`/api/scenarios/${id}/items`)).json()) as Array<{ title: string; amount: number; category: string }>;
}

async function openPicker(page: Page) {
  await page.getByRole("button", { name: /A plan item changes/ }).click();
  const popover = page.getByRole("dialog", { name: "A plan item changes" });
  await expect(popover).toBeVisible();
  return popover;
}

test.describe("What-if › A plan item changes", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Stops entirely adds one line against the plan item, with an Undo that takes it away", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    const popover = await openPicker(page);
    await expect(popover.getByLabel("Plan item").locator("optgroup")).toHaveCount(2);
    await popover.getByLabel("Plan item").selectOption({ label: "Rent · −$1,500 · Monthly" });
    await expect(popover.getByLabel("Stops entirely")).toBeChecked();
    await popover.getByRole("button", { name: "Add the change" }).click();

    const row = page.locator('[data-state="what-if-line"]').filter({ hasText: "Rent stops" });
    await expect(row).toContainText("$1,500.00");
    await expect(page.getByTestId("undo-notice")).toContainText("Rent stops in A roommate.");
    expect(await lines(page, id)).toEqual([expect.objectContaining({ title: "Rent stops", amount: 1500, category: "Rent" })]);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator('[data-state="what-if-line"]')).toHaveCount(0);
    expect(await lines(page, id)).toEqual([]);
  });

  test("Changes to a new amount stops the item and opens its new line in place, ready for the amount", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    const popover = await openPicker(page);
    await popover.getByLabel("Plan item").selectOption({ label: "Rent · −$1,500 · Monthly" });
    await popover.getByLabel("Changes to a new amount").check();
    await popover.getByRole("button", { name: "Add the change" }).click();

    const form = page.getByTestId("forecast-modal");
    await expect(form).toHaveClass(/is-in-place/);
    await expect(page.locator('[data-state="what-if-line"]').filter({ hasText: "Rent now" })).toBeVisible();
    await expect(page.locator("#forecast-title")).toHaveValue("Rent at the new amount");
    await expect(page.locator("#forecast-category")).toHaveValue("Rent");
    await expect(page.locator("#forecast-amount")).toBeFocused();
    // Its month is the stop's: a start suggested from past charges must not move it.
    expect(await page.evaluate(() => (window as unknown as { ForecastFormController: { startPickedByUser: boolean } }).ForecastFormController.startPickedByUser)).toBe(true);
    await expect(page.getByTestId("undo-notice")).toContainText("Rent now in A roommate.");
    await page.locator("#forecast-amount").fill("750");
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/scenarios?compare=")), form.getByRole("button", { name: /Save|Add/ }).click()]);

    await expect(page.locator('[data-state="what-if-line"]')).toHaveCount(2);
    expect(await lines(page, id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Rent now", amount: 1500 }),
        expect.objectContaining({ title: "Rent at the new amount", amount: -750, category: "Rent" }),
      ]),
    );
    // The stop's Undo goes with the reload that shows the saved line, so it can't leave the new line counted alone.
    await expect(page.getByTestId("undo-notice")).toHaveCount(0);
  });

  test("Paycheck stops entirely: income is set against the plan with a negative line", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    const popover = await openPicker(page);
    await popover.getByLabel("Plan item").selectOption({ label: "Paycheck · $5,700 · Monthly" });
    await popover.getByRole("button", { name: "Add the change" }).click();
    await expect(page.locator('[data-state="what-if-line"]').filter({ hasText: "Paycheck stops" })).toBeVisible();
    expect(await lines(page, id)).toEqual([expect.objectContaining({ title: "Paycheck stops", amount: -5700 })]);
  });

  test("a change of amount left unsaved keeps an Undo that takes the stop away", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    const popover = await openPicker(page);
    await popover.getByLabel("Plan item").selectOption({ label: "Rent · −$1,500 · Monthly" });
    await popover.getByLabel("Changes to a new amount").check();
    await popover.getByRole("button", { name: "Add the change" }).click();
    await expect(page.getByTestId("forecast-modal")).toHaveClass(/is-in-place/);
    await page.getByTestId("forecast-modal").getByRole("button", { name: "Cancel" }).click();

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator('[data-state="what-if-line"]')).toHaveCount(0);
    expect(await lines(page, id)).toEqual([]);
  });

  test("Undo while the new line is open takes the stop away and the open line with it", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    const popover = await openPicker(page);
    await popover.getByLabel("Plan item").selectOption({ label: "Rent · −$1,500 · Monthly" });
    await popover.getByLabel("Changes to a new amount").check();
    await popover.getByRole("button", { name: "Add the change" }).click();
    await expect(page.getByTestId("forecast-modal")).toHaveClass(/is-in-place/);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator('[data-state="what-if-line"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="forecast-modal"].is-in-place')).toHaveCount(0);
    expect(await lines(page, id)).toEqual([]);
  });

  test("Cancel and Escape close the picker without a change; after a swap it binds once", async ({ page }) => {
    const id = await seed(page);
    await page.goto(`/api/scenarios?compare=${id}`);
    let popover = await openPicker(page);
    await popover.getByRole("button", { name: "Cancel" }).click();
    await expect(popover).toBeHidden();
    await expect(page.getByRole("button", { name: /A plan item changes/ })).toBeFocused();
    popover = await openPicker(page);
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    expect(await lines(page, id)).toEqual([]);

    await withHtmxSwap(page, () => page.evaluate(() => (window as unknown as { WhatIfController: { reload(): Promise<void> } }).WhatIfController.reload()));
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/plan-item-changes")) posts.push(r.url());
    });
    popover = await openPicker(page);
    await popover.getByRole("button", { name: "Add the change" }).click();
    await expect(page.getByTestId("undo-notice")).toBeVisible();
    expect(posts).toHaveLength(1);
  });
});

test.describe("What-if › A plan item changes at 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  async function fitsTheScreen(page: Page): Promise<void> {
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
    const button = (await page.getByTestId("whatif-plan-item-change").boundingBox())!;
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.x + button.width).toBeLessThanOrEqual(390);
  }

  test("the card's tools wrap rather than scroll sideways, with the button or its reason", async ({ page }) => {
    const id = await seed(page);
    const past = await page.request.post("/api/scenarios", { data: { name: "Long ago", start_month: "2020-01", end_month: "2020-02", items: [] } });
    const pastId = (await past.json()).id;

    await page.goto(`/api/scenarios?compare=${id}`);
    await fitsTheScreen(page);
    const popover = await openPicker(page);
    await expect(popover.getByRole("button", { name: "Add the change" })).toBeInViewport();

    await page.goto(`/api/scenarios?compare=${pastId}`);
    await expect(page.getByTestId("whatif-plan-item-change-disabled-reason")).toBeVisible();
    await fitsTheScreen(page);
  });
});
