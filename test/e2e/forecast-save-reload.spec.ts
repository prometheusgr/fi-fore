import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { planRow, planRowAction } from "./helpers/planItems";
import {
  createCategory,
  createForecast,
  deleteForecast,
} from "./helpers/test-data";

/**
 * E2E tests for forecast save and reload functionality
 *
 * These tests verify that saving a forecast item properly triggers
 * an htmx-based page reload without full page refresh.
 */

test.describe("Forecast Save and Reload", () => {
  let testForecastId: number;

  test.beforeEach(async ({ page }) => {
    // Create a test category and forecast to ensure data exists
    await createCategory(page, "Test Category");

    const forecast = await createForecast(page, {
      category: "Test Category",
      amount: -100,
      frequency: "monthly",
      notes: "E2E forecast save/reload test item",
      account_type: "cash",
      forecast_type: "transaction",
    });
    testForecastId = forecast.id;

    // Start from root page to ensure htmx is loaded
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Navigate to Plan items using htmx
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = window as any;
      if (w.htmx) {
        w.htmx.ajax("GET", "/api/forecasts", {
          target: "#main",
          swap: "innerHTML",
        });
      }
    });

    await expect(page.getByTestId("page-name")).toHaveText("Plan items");
    await page.waitForLoadState("networkidle");
  });

  test.afterEach(async ({ page }) => {
    if (testForecastId) {
      await deleteForecast(page, testForecastId);
    }
  });

  test("should save new forecast item and reload view using htmx", async ({
    page,
  }) => {
    // Listen for console errors
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    // Click Add plan item
    const addButton = page.locator('button:has-text("Add plan item")');
    await expect(addButton).toBeVisible();
    await addButton.click();

    // Wait for modal to appear
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();
    await expect(modal.locator(".modal-header h2")).toContainText("Add plan item");

    // Fill in the form
    const categorySelect = modal.locator("#forecast-category");
    const selectedCategory = await categorySelect.evaluate((el) => {
      const select = el as HTMLSelectElement;
      const fallback = Array.from(select.options).find((option) => option.value);
      return fallback?.value ?? "";
    });
    expect(selectedCategory).toBeTruthy();
    await categorySelect.selectOption(selectedCategory);
    await modal.locator("#forecast-amount").fill("-100.00");
    await modal.locator("#forecast-frequency").selectOption("monthly");
    await modal.locator("#forecast-type").selectOption("transaction");
    await modal.locator("#forecast-account-type").selectOption("cash");
    await modal.locator("#forecast-notes").fill("Test forecast item");

    // Register the reload-GET wait before clicking: the reload can land before the modal-hidden check resolves.
    const reloadResponse = page.waitForResponse(
      (resp) => resp.url().includes("/api/forecast") && resp.request().method() === "GET",
      { timeout: 10000 },
    );

    // Save the form and wait for HTMX POST to complete
    const [saveResponse] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes("/api/forecast") && resp.request().method() === "POST",
        { timeout: 10000 },
      ),
      modal.locator('button:has-text("Save")').click(),
    ]);
    expect(saveResponse.ok()).toBeTruthy();

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 5000 });

    // Wait for the view to reload (HTMX GET after save)
    await reloadResponse;

    // Verify no htmx-related errors
    const htmxErrors = consoleErrors.filter((err) =>
      err.includes("htmx is not defined"),
    );
    expect(htmxErrors).toHaveLength(0);

    // Verify the page is still on Plan items
    await expect(page.getByTestId("page-name")).toHaveText("Plan items");

    // Verify the new forecast item appears in the table (use first() since beforeEach also created one)
    await expect(planRow(page, "Test forecast item").first()).toBeAttached({ timeout: 3000 });
  });

  test("should edit existing forecast item and reload view using htmx", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    // Find and click the first edit button (we created a forecast in beforeEach)
    await planRowAction(page, "Edit");

    // Wait for modal to appear
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();
    await expect(modal.locator(".modal-header h2")).toContainText("Edit plan item");

    // Modify the notes field
    const notesField = modal.locator("#forecast-notes");
    const newNotes = `Updated ${Date.now()}`;
    await notesField.fill(newNotes);

    // Ensure required fields remain populated before saving.
    const categoryValue = await modal.locator("#forecast-category").inputValue();
    if (!categoryValue) {
      const fallbackCategory = await modal.locator("#forecast-category").evaluate((el) => {
        const select = el as HTMLSelectElement;
        return Array.from(select.options).find((option) => option.value)?.value ?? "";
      });
      expect(fallbackCategory).toBeTruthy();
      await modal.locator("#forecast-category").selectOption(fallbackCategory);
    }

    const amountValue = await modal.locator("#forecast-amount").inputValue();
    if (!amountValue) {
      await modal.locator("#forecast-amount").fill("-100.00");
    }

    const frequencyValue = await modal.locator("#forecast-frequency").inputValue();
    if (!frequencyValue) {
      await modal.locator("#forecast-frequency").selectOption("monthly");
    }

    // Register the reload-GET wait before clicking: the reload can land before the modal-hidden check resolves.
    const reloadResponse = page.waitForResponse(
      (resp) => resp.url().includes("/api/forecast") && resp.request().method() === "GET",
      { timeout: 10000 },
    );
    const [saveResponse] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes("/api/forecast") &&
          resp.request().method() === "PUT",
        { timeout: 10000 },
      ),
      modal.locator('button:has-text("Save changes")').click(),
    ]);
    expect(saveResponse.ok()).toBeTruthy();

    await expect(modal).not.toBeVisible({ timeout: 5000 });
    await reloadResponse;

    // Verify no htmx-related errors
    const htmxErrors = consoleErrors.filter((err) =>
      err.includes("htmx is not defined"),
    );
    expect(htmxErrors).toHaveLength(0);

    // Verify the page is still on Plan items
    await expect(page.getByTestId("page-name")).toHaveText("Plan items");
  });

  test("should delete forecast item and reload view using htmx", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });


    // The delete answers, then the view reloads through htmx.ajax.
    await withHtmxSwap(page, async () => {
      await Promise.all([
        page.waitForResponse((resp) => resp.url().includes("/api/forecast/items/") && resp.request().method() === "DELETE"),
        planRowAction(page, "Delete"),
      ]);
    });

    // Verify no htmx-related errors
    const htmxErrors = consoleErrors.filter((err) =>
      err.includes("htmx is not defined"),
    );
    expect(htmxErrors).toHaveLength(0);

    // Verify the page is still on Plan items
    await expect(page.getByTestId("page-name")).toHaveText("Plan items");

    // Forecast was deleted by the test, so clear the ID to skip afterEach cleanup
    testForecastId = 0;
  });

  test("should verify htmx library is loaded on page", async ({ page }) => {
    const htmxExists = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return typeof (window as any).htmx !== "undefined";
    });

    expect(htmxExists).toBeTruthy();
  });
});
