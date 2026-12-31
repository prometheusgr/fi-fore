import type { Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

/**
 * #441: htmx binds hx-* on swapped content only in its settle task, so a control
 * used before the settle is inert. The shared wait keeps specs out of that window.
 */

// The nav bar is part of the swapped page, so a swap replaces the Transactions link with an unbound one.
const NAV_LINK = '[data-testid="nav-bar"] [data-testid="nav-item-transactions"]';

// htmx settles ~20ms after a swap lands; widen the window so the race is deterministic.
async function widenSettleWindow(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as { htmx: { config: { defaultSettleDelay: number } } }
    ).htmx.config.defaultSettleDelay = 2000;
  });
}

// Records, per request to `path`, whether htmx sent it (bound control) or the browser did (unbound).
function htmxRequests(page: Page, path: string): boolean[] {
  const seen: boolean[] = [];
  page.on("request", (request: Request) => {
    if (new URL(request.url()).pathname === path) {
      seen.push(request.headers()["hx-request"] === "true");
    }
  });
  return seen;
}

// Swaps the transactions page into #main without clicking a control, so the swap does not depend on a binding.
async function swapTransactionsPage(page: Page): Promise<void> {
  await page.evaluate(() =>
    (
      window as unknown as {
        htmx: { ajax: (verb: string, path: string, ctx: object) => Promise<void> };
      }
    ).htmx.ajax("GET", "/api/transactions", { target: "#main" }),
  );
}

test.describe("htmx settle wait (#441)", () => {
  test("a control in swapped content is inert until htmx settles", async ({
    page,
  }) => {
    await page.goto("/api/transactions");
    await widenSettleWindow(page);
    const requests = htmxRequests(page, "/api/transactions");

    await page.locator(NAV_LINK).click();
    await expect(page.locator("#main > .page-container")).toHaveClass(/htmx-added/);

    await page.locator(NAV_LINK).click();

    // A plain browser navigation, not an htmx request: the swapped link was never bound.
    expect(requests.at(-1)).toBe(false);
  });

  test("the shared wait leaves the swapped control live", async ({ page }) => {
    await page.goto("/api/transactions");
    await widenSettleWindow(page);
    const requests = htmxRequests(page, "/api/transactions");

    await withHtmxSwap(page, async () => {
      await page.locator(NAV_LINK).click();
    });
    await page.locator(NAV_LINK).click();

    expect(requests.at(-1)).toBe(true);
  });

  test("a settle left over from an earlier swap does not end the wait", async ({
    page,
  }) => {
    await page.goto("/api/transactions");
    await widenSettleWindow(page);
    const requests = htmxRequests(page, "/api/transactions");

    // A swap that is still waiting for its settle.
    await page.evaluate(() => {
      (window as unknown as { __firstSettle?: Promise<void> }).__firstSettle = new Promise<void>((resolve) => {
        document.addEventListener("htmx:afterSettle", () => resolve(), { once: true });
      });
    });
    await swapTransactionsPage(page);

    await withHtmxSwap(page, async () => {
      // The earlier settle lands inside the armed wait, a full settle window before this swap settles.
      await page.evaluate(() => (window as unknown as { __firstSettle?: Promise<void> }).__firstSettle);
      await swapTransactionsPage(page);
    });

    // The content of the last swap is settled, so its link goes through htmx.
    await page.locator(NAV_LINK).click();

    expect(requests.at(-1)).toBe(true);
  });
});
