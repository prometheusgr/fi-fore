import type { Page } from "@playwright/test";
import { planRow, planRowAction } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import { createCategory } from "./helpers/test-data";

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function openAddModal(page: Page) {
  await page.goto("/api/forecasts");
  await page.getByTestId("plan-add").click();
  const modal = page.getByTestId("forecast-modal");
  await expect(modal).toBeVisible();
  return modal;
}

test.describe("Forecast modal: new category inline (#558)", () => {
  test("creates a category, selects it, keeps other fields, and saves", async ({ page }) => {
    const parent = `E2E-NC-P-${stamp()}`;
    const name = `E2E-NC-${stamp()}`;
    await createCategory(page, parent);
    const modal = await openAddModal(page);
    await modal.locator("#forecast-amount").fill("-42.5");
    await modal.locator("#forecast-notes").fill("keep me");

    await modal.getByTestId("new-category-toggle").click();
    await expect(modal.getByTestId("new-category-toggle")).toBeHidden();
    await expect(modal.getByTestId("new-category-name")).toBeFocused();
    await modal.getByTestId("new-category-parent").selectOption({ label: parent });
    await modal.getByTestId("new-category-name").fill(name);
    await modal.getByTestId("new-category-submit").click();

    await expect(modal.getByTestId("forecast-category-select")).toHaveValue(name);
    await expect(modal.getByTestId("new-category-form")).toBeHidden();
    await expect(modal.getByTestId("new-category-toggle")).toBeVisible();
    await expect(modal.locator("#forecast-amount")).toHaveValue("-42.5");
    await expect(modal.locator("#forecast-notes")).toHaveValue("keep me");
    expect(page.url()).toContain("/api/forecast");

    await modal.locator('button[type="submit"]').click();
    await expect(modal).toBeHidden();
    await expect(planRow(page, name).first()).toBeAttached();
  });

  test("shows the duplicate error inline, keeps the form open and the values", async ({ page }) => {
    const existing = `E2E-NC-D-${stamp()}`;
    await createCategory(page, existing);
    const modal = await openAddModal(page);
    await modal.locator("#forecast-amount").fill("-10");

    await modal.getByTestId("new-category-toggle").click();
    await modal.getByTestId("new-category-name").fill(existing);
    await modal.getByTestId("new-category-submit").click();

    await expect(modal.getByTestId("new-category-error")).toContainText("Couldn't create category:");
    await expect(modal.getByTestId("new-category-name")).toBeEnabled();
    await expect(modal.getByTestId("new-category-submit")).toHaveText("Add");
    await expect(modal.locator("#forecast-amount")).toHaveValue("-10");

    await modal.getByTestId("new-category-cancel").click();
    await expect(modal.getByTestId("new-category-form")).toBeHidden();
    await expect(modal.getByTestId("new-category-name")).toHaveValue("");
  });

  test("disables the form while creating", async ({ page }) => {
    const modal = await openAddModal(page);
    await page.route("**/api/categories/quick", async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await modal.getByTestId("new-category-toggle").click();
    await modal.getByTestId("new-category-name").fill(`E2E-NC-L-${stamp()}`);
    await modal.getByTestId("new-category-submit").click();

    await expect(modal.getByTestId("new-category-submit")).toHaveText("Adding…");
    await expect(modal.getByTestId("new-category-submit")).toBeDisabled();
    await expect(modal.getByTestId("new-category-name")).toBeDisabled();
    await expect(modal.getByTestId("new-category-form")).toContainText("Creating category…");
    await expect(modal.getByTestId("new-category-form")).toBeHidden();
  });

  test("is in the edit modal too, and works after an HTMX swap", async ({ page }) => {
    const category = `E2E-NC-E-${stamp()}`;
    await createCategory(page, category);
    const res = await page.request.post("/api/forecast/items", {
      data: {
        category,
        amount: -5,
        frequency: "monthly",
        forecast_type: "transaction",
        account_type: "cash",
      },
    });
    expect(res.ok()).toBe(true);
    await page.goto("/api/forecasts");
    await planRowAction(page, "Edit");
    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByTestId("new-category-toggle")).toBeVisible();
    await modal.getByRole("button", { name: "Cancel" }).click();

    await page.evaluate(() =>
      (window as unknown as { htmx: { ajax: (m: string, u: string, o: object) => void } }).htmx.ajax(
        "GET",
        "/api/forecast",
        { target: "#main", swap: "innerHTML" },
      ),
    );
    await page.getByTestId("plan-add").click();
    await page.getByTestId("new-category-toggle").click();
    await expect(page.getByTestId("new-category-form")).toBeVisible();
    await expect(
      page.locator("[data-testid=forecast-modal] [onclick], [data-testid=forecast-modal] [onchange]"),
    ).toHaveCount(0);
  });
});
