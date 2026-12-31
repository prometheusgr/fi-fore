import type { Page } from "@playwright/test";
import { planRowAction } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, seedOnboardedHousehold } from "./helpers/test-data";

// #2212: the plan items page and its flows say Plan, never Forecast; the plan is the budget and forecast in one.

const RENT = "E2E-2212-Rent";
const SUBTITLE = "Your budget and forecast in one: what you expect to come in and go out.";

// Visible words and the names a screen reader or tooltip gives; ids, classes and URLs are not read.
// The subtitle says "budget and forecast in one" on purpose, so people who think in those words find the page.
async function forecastWords(page: Page): Promise<string[]> {
  return page.evaluate((allowed) => {
    const mentions = (text: string) => /forecast/i.test(text.split(allowed).join(" "));
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null || el.tagName === "BODY";
    const hits: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el) || ["SCRIPT", "STYLE", "TEMPLATE"].includes(el.tagName)) continue;
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && mentions(node.textContent ?? "")) hits.push(`text: ${node.textContent!.trim()}`);
      }
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = el.getAttribute(name);
        if (value && mentions(value)) hits.push(`${name}: ${value}`);
      }
    }
    if (mentions(document.title)) hits.push(`document.title: ${document.title}`);
    return hits;
  }, SUBTITLE);
}

test.describe("Plan items say Plan, never Forecast (#2212)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("the empty page and its nav entry", async ({ page }) => {
    await page.goto("/api/forecasts");
    await expect(page.getByRole("heading", { level: 1 }).or(page.locator("h1, h2").first())).toBeVisible();

    expect(await forecastWords(page)).toEqual([]);
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-forecasts")).toHaveText(/Plan items/);
  });

  test("the page with items and its nav description", async ({ page }) => {
    await createCategory(page, RENT);
    await createForecast(page, { category: RENT, amount: -1200, frequency: "monthly", account_type: "cash" });
    await page.goto("/api/forecasts");

    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-forecasts")).toHaveAttribute("title", SUBTITLE);
    await expect(page.getByRole("button", { name: "+ Add plan item" })).toBeVisible();
    expect(await forecastWords(page)).toEqual([]);
  });

  test("a filter that matches nothing", async ({ page }) => {
    await createCategory(page, RENT);
    await createForecast(page, { category: RENT, amount: -1200, frequency: "monthly", account_type: "cash" });
    await page.goto("/api/forecasts?frequency=yearly");

    await expect(page.getByText(/No plan items match/)).toBeVisible();
    expect(await forecastWords(page)).toEqual([]);
  });

  test("the add and edit forms", async ({ page }) => {
    await createCategory(page, RENT);
    await createForecast(page, { category: RENT, amount: -1200, frequency: "monthly", account_type: "cash" });
    await page.goto("/api/forecasts");

    await page.getByRole("button", { name: "+ Add plan item" }).click();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByRole("heading", { name: "Add plan item" })).toBeVisible();
    expect(await forecastWords(page)).toEqual([]);
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal.getByRole("heading", { name: "Add plan item" })).toBeHidden();

    await planRowAction(page, "Edit");
    await expect(modal.getByRole("heading", { name: "Edit plan item" })).toBeVisible();
    expect(await forecastWords(page)).toEqual([]);
  });

  test("Plan import, recurring proposals and What-if", async ({ page }) => {
    for (const url of ["/api/forecasts/import", "/api/forecasts?show=history", "/api/scenarios"]) {
      await page.goto(url);
      await expect(page.getByTestId("page-container")).toBeVisible();
      expect(await forecastWords(page), url).toEqual([]);
    }
  });
});
