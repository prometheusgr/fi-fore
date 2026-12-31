import { test, expect } from "./fixtures";
import { pageEmptyState } from "./helpers/empty-state";
import { withHtmxSwap } from "./helpers/htmx";

test.describe("Bank connections (#737)", () => {
  test("Setup offers SimpleFIN connection (#2475) and nothing called Import & Connections", async ({ page }) => {
    await page.goto("/api/setup");
    const hub = page.getByTestId("setup-hub");

    await expect(hub.getByRole("link", { name: "SimpleFIN connection", exact: true })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Import & Connections");
    await expect(hub.getByRole("link", { name: "SimpleFIN connection", exact: true })).toHaveAttribute(
      "href",
      "/api/live-connections",
    );
  });

  test("the page is titled SimpleFIN connection (#2475) and points at Import", async ({ page }) => {
    await page.goto("/api/live-connections");

    await expect(page.getByRole("heading", { name: "SimpleFIN connection", level: 1 })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Live Connections");
    await expect(page.getByTestId("bank-connections-import-link")).toBeVisible();
  });

  test("it no longer offers CSV import; Connect SimpleFIN lands on the Import hub's token form", async ({
    page,
  }) => {
    await page.goto("/api/live-connections");
    await expect(page.getByTestId("import-csv-link")).toHaveCount(0);
    await expect(pageEmptyState(page)).toContainText("No bank connected.");
    await expect(page.getByTestId("simplefin-token-input")).toHaveCount(0);

    const connect = pageEmptyState(page).getByRole("link", { name: "Connect SimpleFIN" });
    await expect(connect).toBeVisible();
    await withHtmxSwap(page, () => connect.click());

    await expect(page).toHaveURL(/\/api\/import\?option=sync/);
    // The hub's Sync option (#735).
    await expect(page.getByTestId("simplefin-token-input")).toBeVisible();
  });

  test("the page still sits under Setup in the nav", async ({ page }) => {
    await page.goto("/api/live-connections");
    await expect(page.getByTestId("nav-bar").getByTestId("nav-more-toggle")).toHaveClass(/active/);
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-setup")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "SimpleFIN connection", level: 1 })).toBeVisible();
  });
});
