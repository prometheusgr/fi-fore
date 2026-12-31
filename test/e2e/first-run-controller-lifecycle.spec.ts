import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");

/**
 * First run reuses the live-connections controller for its token and mapping steps (#795).
 * Controller Lifecycle Pattern: no inline handlers, init on load and after every swap,
 * one binding per container.
 */

const CONNECT_PATH = "/api/live-connections/simplefin/connect";
const TOKEN = Buffer.from("https://bridge.simplefin.org/simplefin/claim/e2e-795-lifecycle").toString("base64");

const MAPPING = generateSimpleFinMapping(
  {
    notices: [],
    rows: [
      {
        id: "LC-1",
        name: "Everyday Checking",
        institution: "First Bank",
        balance: 10,
        selectedAccountId: null,
        suggested: false,
        guessedType: "cash",
        newAccount: { name: "Everyday Checking", accountType: "cash" },
      },
    ],
    options: [{ id: 3, name: "Savings" }],
  },
  "first-run",
);

async function inlineHandlerCount(page: Page): Promise<number> {
  return page.locator("[onclick], [onchange], [onsubmit], [oninput]").count();
}

test.describe("First run controller lifecycle", () => {
  test("Connect your bank binds the controller once and has no inline handlers", async ({ page }) => {
    await page.goto("/first-run/connect");

    await expect(page.getByTestId("first-run-connect")).toBeVisible();
    expect(await inlineHandlerCount(page)).toBe(0);
    await expect(page.locator('[data-controller="live-connections"]')).toHaveAttribute("data-bound", "true");
  });

  test("the account mapping swapped in shows New account fields on load, and re-init does not double-bind", async ({
    page,
  }) => {
    await page.route((url) => url.pathname === CONNECT_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }));
    await page.goto("/first-run/connect");
    await page.getByTestId("first-run-token").fill(TOKEN);
    await withHtmxSwap(page, () => page.getByTestId("first-run-connect-submit").click());

    // The swap replaced the form, not the controller's container: still bound, fields shown without a change event.
    await expect(page.getByTestId("simplefin-new-name-LC-1")).toBeVisible();
    await expect(page.locator('[data-controller="live-connections"]')).toHaveAttribute("data-bound", "true");
    expect(await inlineHandlerCount(page)).toBe(0);

    // Re-running init after the swap must not stack a second change listener.
    const toggles = await page.evaluate(() => {
      const root = document.querySelector('[data-controller="live-connections"]') as HTMLElement;
      const select = root.querySelector('[data-testid="simplefin-map-select-LC-1"]') as HTMLSelectElement;
      const controller = (window as unknown as { LiveConnectionsController: { init(): void } }).LiveConnectionsController;
      controller.init();
      controller.init();
      let changes = 0;
      root.addEventListener("change", () => (changes += 1));
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return { changes, hidden: (root.querySelector(".simplefin-new-account") as HTMLElement).hidden };
    });
    expect(toggles.changes).toBe(1);
    expect(toggles.hidden).toBe(true);

    // Picking New account again brings the fields back.
    await page.getByTestId("simplefin-map-select-LC-1").selectOption("new");
    await expect(page.getByTestId("simplefin-new-name-LC-1")).toBeVisible();
  });

  test("an error from the claim is shown in the first-run error slot after a swap", async ({ page }) => {
    await page.goto("/first-run/connect");

    // The real route refuses an empty token with a 400; htmx would drop that body, the controller shows it.
    await page.getByTestId("first-run-connect-submit").click();
    await expect(page.getByTestId("simplefin-error")).toContainText("Paste the setup token from SimpleFIN Bridge.");

    // A second failure replaces the message rather than stacking another.
    await page.getByTestId("first-run-connect-submit").click();
    await expect(page.getByTestId("simplefin-error").locator(".alert")).toHaveCount(1);
  });
});
