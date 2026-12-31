import { test, expect } from "./fixtures";
import { planRow, planRowAction } from "./helpers/planItems";
import { createCategory, createForecast } from "./helpers/test-data";

// A plan item's Name is what the household reads; its Transaction matching text is what the bank says (#2283).

test.describe("Plan item title and matching text (#2283)", () => {
  test("saves both fields, lists the title, and reopens with both", async ({ page }) => {
    const category = `E2E-Name-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -80, frequency: "monthly", target_month: "2026-01", notes: "AMZN MKTP US" });
    await page.goto(`/api/forecasts?category=${encodeURIComponent(category)}`);

    await planRowAction(page, "Edit", "AMZN MKTP US");
    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByLabel("Transaction matching text")).toHaveValue("AMZN MKTP US");
    await expect(modal.getByLabel("Name", { exact: true })).toHaveValue("");

    await modal.getByLabel("Name", { exact: true }).fill("Household supplies");
    await modal.getByLabel("Transaction matching text").fill("AMZN MKTP");
    const [save] = await Promise.all([
      page.waitForRequest((req) => req.method() === "PUT" && req.url().includes("/api/forecast/items/")),
      page.waitForResponse((resp) => resp.url().includes("/api/forecasts?") && resp.url().includes("category=")),
      modal.locator('button[type="submit"]').click(),
    ]);
    expect(save.postDataJSON()).toMatchObject({ title: "Household supplies", notes: "AMZN MKTP" });

    await expect(planRow(page, "Household supplies")).toBeVisible();
    await expect(page.getByTestId("plan-results")).not.toContainText("AMZN MKTP");

    await planRowAction(page, "Edit", "Household supplies");
    await expect(modal.getByLabel("Name", { exact: true })).toHaveValue("Household supplies");
    await expect(modal.getByLabel("Transaction matching text")).toHaveValue("AMZN MKTP");
  });
});
