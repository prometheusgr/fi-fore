import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #1434: the trail is recorded and rendered by public/breadcrumb-controller.js, with no inline handlers.

// A real in-app htmx GET into #main, as a link on Days would make (Transactions moved to the sidebar, #1565).
async function openTransactionsFromDays(page: Page): Promise<void> {
  await withHtmxSwap(page, () => page.evaluate(() => window.htmx.ajax("GET", "/api/transactions", { target: "#main", swap: "innerHTML" })));
}

test.describe("Breadcrumb trail - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("renders with no inline handlers", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    const trail = page.getByTestId("breadcrumb-trail");
    await expect(trail).toBeVisible();
    const inline = await trail.evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll("*"))].filter((el) =>
        ["onclick", "onchange", "oninput"].some((attr) => el.hasAttribute(attr)),
      ).length,
    );
    expect(inline).toBe(0);
  });

  test("survives repeated swaps without duplicate handlers: one crumb click sends one request", async ({ page }) => {
    await page.goto("/home");
    for (const url of ["/days", "/api/accounts", "/api/setup"]) {
      await withHtmxSwap(page, () => page.evaluate((target) => window.htmx.ajax("GET", target, { target: "#main", swap: "innerHTML" }), url));
    }
    const records = await page.evaluateHandle(() => {
      const controller = (window as unknown as { BreadcrumbController: { init(): void; record(url: string): void } }).BreadcrumbController;
      controller.init();
      controller.init();
      const calls = { count: 0 };
      const original = controller.record.bind(controller);
      controller.record = (url: string) => {
        calls.count += 1;
        original(url);
      };
      return calls;
    });

    let homeRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/home") homeRequests += 1;
    });
    await withHtmxSwap(page, () => page.getByTestId("breadcrumb-trail").getByTestId("breadcrumb-link-0").click());
    await expect(page).toHaveURL(/\/home$/);
    expect(homeRequests).toBe(1);
    expect(await records.evaluate((calls) => calls.count)).toBe(1);
    await expect(page.getByTestId("breadcrumb-trail")).toBeHidden();
  });
});
