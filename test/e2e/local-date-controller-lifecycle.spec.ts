import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";

import type { Page } from "@playwright/test";

const SYNCED_AT = "2026-10-13T03:46:54.000Z";

async function swapInTimestamp(page: Page): Promise<void> {
  await page.evaluate((iso) => {
    const main = document.querySelector(".page-content")!;
    main.insertAdjacentHTML(
      "beforeend",
      `<p data-testid="swapped-date"><time datetime="${iso}" data-local-date>server-day</time></p>`,
    );
    main.dispatchEvent(
      new CustomEvent("htmx:afterSwap", { bubbles: true, detail: { target: main } }),
    );
  }, SYNCED_AT);
}

test.describe("LocalDate controller west of UTC (#288)", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("shows the browser's local day after an HTMX swap", async ({ page }) => {
    await page.goto("/api/transactions");
    await swapInTimestamp(page);
    await expect(page.getByTestId("swapped-date")).toHaveText("2026-10-12");
  });

  test("a short-date marker shows the browser's local day as month and day (#1999)", async ({ page }) => {
    await page.goto("/api/transactions");
    await page.evaluate((iso) => {
      const main = document.querySelector(".page-content")!;
      main.insertAdjacentHTML("beforeend", `<p data-testid="short-date"><time datetime="${iso}" data-local-date="short">server-day</time></p>`);
      main.dispatchEvent(new CustomEvent("htmx:afterSwap", { bubbles: true, detail: { target: main } }));
    }, SYNCED_AT);
    await expect(page.getByTestId("short-date")).toHaveText("Oct 12");
  });

  test("shows the browser's local day on first page load", async ({ page }) => {
    await page.route("**/api/transactions", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        '<div class="page-content">',
        `<div class="page-content"><p data-testid="loaded-date"><time datetime="${SYNCED_AT}" data-local-date>server-day</time></p>`,
      );
      await route.fulfill({ response, body });
    });
    await page.goto("/api/transactions");
    await expect(page.getByTestId("loaded-date")).toHaveText("2026-10-12");
  });
});

test.describe("LocalDate controller east of UTC (#288)", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("shows the browser's local day after an HTMX swap", async ({ page }) => {
    await page.goto("/api/transactions");
    await swapInTimestamp(page);
    await expect(page.getByTestId("swapped-date")).toHaveText("2026-10-13");
  });

  test("month range keeps the month's own first and last day", async ({ page }) => {
    await page.goto("/api/transactions");
    const range = await page.evaluate(() => (window as unknown as AppWindow).LocalDate.monthRange("2026-10"));
    expect(range).toEqual({ dateFrom: "2026-10-01", dateTo: "2026-10-31" });
  });
});
