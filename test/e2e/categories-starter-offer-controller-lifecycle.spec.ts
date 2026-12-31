import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { seedV1Categories } from "./helpers/starterOfferSeed";

// #936 controller lifecycle. Apply and Keep (#934) are stubbed here: this spec is about the controller, not the writes.

const APPLIED = {
  success: true,
  data: {
    applied: [
      { key: "home mortgage", kind: "rename" },
      { key: "rent", kind: "move" },
      { key: "hoa", kind: "add" },
    ],
    skipped: [{ name: "Child/Dependent", reason: "Childcare already exists" }],
    unknown: [],
  },
};

// Every write reloads the whole page at its own Show and search (#2477).
const pageReload = (r: { url: () => string; request: () => { method: () => string } }) =>
  r.request().method() === "GET" && new URL(r.url()).pathname === "/api/categories";

async function stubOffer(page: Page, apply: { status: number; body?: unknown }) {
  const calls = { apply: [] as unknown[], keep: 0 };
  await page.route("**/api/categories/starter-offer/apply", (route) => {
    calls.apply.push(route.request().postDataJSON());
    return route.fulfill({
      status: apply.status,
      contentType: "application/json",
      body: JSON.stringify(apply.body ?? {}),
    });
  });
  await page.route("**/api/categories/starter-offer/keep", (route) => {
    calls.keep += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kept: true }) });
  });
  return calls;
}

test.describe("Starter offer controller lifecycle (#936)", () => {
  test.beforeEach(async ({ page, workerBaseURL, workerDbPath }) => {
    await seedV1Categories(workerDbPath);
    await page.goto(`${workerBaseURL}/api/categories`);
    await expect(page.getByTestId("starter-offer-notice")).toBeVisible();
  });

  test("the notice and modal carry data-action and no inline handlers", async ({ page }) => {
    await expect(page.locator('[data-controller="category-edit"] [onclick], [data-controller="category-edit"] [onchange]')).toHaveCount(0);
    await expect(page.locator("#starter-offer-modal [onclick], #starter-offer-modal [onchange]")).toHaveCount(0);
    await expect(page.getByTestId("starter-offer-review")).toHaveAttribute("data-action", "starter-offer-review");
    await expect(page.getByTestId("starter-offer-apply")).toHaveAttribute("data-action", "starter-offer-apply");
  });

  test("repeated init after HTMX swaps binds the container once", async ({ page }) => {
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event("htmx:afterSwap"));
    });
    await page.getByTestId("starter-offer-review").click();
    await page.locator('[data-group="rename"] [data-action="starter-offer-collapse"]').click();

    // A double-bound handler would toggle twice and leave the list open.
    await expect(page.locator('[data-group="rename"] .starter-offer-lines')).toBeHidden();
    await expect(page.locator('[data-controller="category-edit"]')).toHaveAttribute("data-bound", "true");
  });

  test("Review still works after the page is swapped in again", async ({ page }) => {
    await page.evaluate(() =>
      (window as unknown as { htmx: { ajax: (m: string, u: string, o: object) => Promise<void> } }).htmx.ajax(
        "GET",
        "/api/categories",
        { target: "#main", swap: "innerHTML" },
      ),
    );
    await expect(page.getByTestId("starter-offer-notice")).toBeVisible();

    await page.getByTestId("starter-offer-review").click();

    await expect(page.getByTestId("starter-offer-modal")).toBeVisible();
    await expect(page.getByTestId("starter-offer-apply")).toBeEnabled();
  });

  test("Apply posts the checked keys, closes the modal, re-renders the list and shows the result", async ({ page }) => {
    const calls = await stubOffer(page, { status: 200, body: APPLIED });
    await page.getByTestId("starter-offer-review").click();
    await page.getByTestId("starter-offer-modal").locator('input[data-line-key="rent"]').uncheck();
    await page.getByTestId("starter-offer-modal").locator('input[data-line-key="hoa"]').check();

    const [swap] = await Promise.all([
      page.waitForResponse(pageReload),
      page.getByTestId("starter-offer-apply").click(),
    ]);

    expect(swap.ok()).toBe(true);
    expect(calls.apply).toHaveLength(1);
    const { keys } = calls.apply[0] as { keys: string[] };
    expect(keys).toContain("home mortgage");
    expect(keys).toContain("hoa");
    expect(keys).not.toContain("rent");
    await expect(page.getByTestId("starter-offer-modal")).toBeHidden();
    await expect(page.getByTestId("starter-offer-result")).toHaveClass(/alert-success/);
    await expect(page.getByTestId("starter-offer-result")).toHaveText(
      "Updated 2 categories and added 1. Your transactions, plan items and rules came along.",
    );
    await expect(page.getByTestId("starter-offer-skipped-result")).toHaveClass(/alert-info/);
    await expect(page.getByTestId("starter-offer-skipped-result")).toHaveText("1 skipped: Childcare already exists");
  });

  test("a failed Apply says nothing changed, keeps the modal open and allows a retry", async ({ page }) => {
    const calls = await stubOffer(page, { status: 500, body: { success: false } });
    await page.getByTestId("starter-offer-review").click();

    await page.getByTestId("starter-offer-apply").click();

    await expect(page.getByTestId("starter-offer-result")).toHaveClass(/alert-error/);
    await expect(page.getByTestId("starter-offer-result")).toHaveText("Nothing was changed. Try again.");
    await expect(page.getByTestId("starter-offer-modal")).toBeVisible();
    await expect(page.getByTestId("starter-offer-apply")).toBeEnabled();
    await page.getByTestId("starter-offer-apply").click();
    await expect.poll(() => calls.apply.length).toBe(2);
    await expect(page.getByTestId("starter-offer-result")).toHaveCount(1);
  });

  test("Keep posts once and swaps the list in without a result message", async ({ page }) => {
    const calls = await stubOffer(page, { status: 200, body: APPLIED });

    await Promise.all([
      page.waitForResponse(pageReload),
      page.getByTestId("starter-offer-keep").click(),
    ]);

    expect(calls.keep).toBe(1);
    await expect(page.getByTestId("starter-offer-result")).toHaveCount(0);
  });

  test("Escape closes the modal and the notice stays", async ({ page }) => {
    await page.getByTestId("starter-offer-review").click();
    await expect(page.getByTestId("starter-offer-modal")).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(page.getByTestId("starter-offer-modal")).toBeHidden();
    await expect(page.getByTestId("starter-offer-notice")).toBeVisible();
  });
});
