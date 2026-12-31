import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { withHtmxSwap } from "./helpers/htmx";
import { getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// Import your plan from a spreadsheet (#1039): upload, preview, accept, see it in Month › Charges, undo.

function planCsv(tag: string, month: string): Buffer {
  return Buffer.from(
    [
      "Name,Category,Bucket,Amount,Frequency,Start month,End month",
      `Rent ${tag},Rent ${tag},Needs,-1350,monthly,${month},`,
      `Streaming ${tag},Streaming ${tag},Wants,-15,monthly,${month},`,
      `Property tax ${tag},Taxes ${tag},Needs,-1200,yearly,${month},`,
      `Broken ${tag},Misc ${tag},,,monthly,${month},`,
    ].join("\n"),
    "utf8",
  );
}

async function previewPlan(page: Page, csv: Buffer): Promise<void> {
  await page.getByLabel("Your plan, saved as CSV").setInputFiles({ name: "plan.csv", mimeType: "text/csv", buffer: csv });
  await withHtmxSwap(page, () => page.getByRole("button", { name: "Show what's in it" }).click());
}

async function acceptPlan(page: Page, count: number): Promise<void> {
  await withHtmxSwap(page, () => page.getByRole("button", { name: `Add ${count} plan items` }).click());
}

test.describe("Import your plan from a spreadsheet (#1039)", () => {
  test("upload from the Forecast page, preview, accept, and Month › Charges shows the items", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const tag = `${Date.now()}`;
    const month = getCurrentMonth();
    await page.goto("/api/forecasts");
    await page.getByRole("button", { name: "More for Plan items" }).click();
    await Promise.all([
      page.waitForURL("**/api/forecasts/import"),
      page.getByRole("link", { name: "Import from a spreadsheet" }).click(),
    ]);
    await expect(page.getByRole("heading", { level: 1, name: "Import your plan" })).toBeVisible();

    await previewPlan(page, planCsv(tag, month));

    await expect(page.getByTestId("plan-import-summary")).toHaveText("Found 3 plan items: 2 monthly, 1 yearly.");
    const items = page.getByTestId("plan-import-items");
    await expect(items.getByRole("row", { name: new RegExp(`Rent ${tag}`) })).toContainText("-$1,350.00");
    await expect(items.getByRole("row", { name: new RegExp(`Streaming ${tag}`) }).getByTestId("category-bucket-assumed")).toHaveText("Assumed · Wants");
    await expect(page.getByTestId("plan-import-rejected")).toContainText("Row 5: No amount");

    await acceptPlan(page, 3);

    await expect(page.getByTestId("plan-import-added")).toHaveText("Added 3 plan items to your plan.");
    await expect(page.getByTestId("undo-notice")).toBeVisible();

    await Promise.all([page.waitForURL(`**/years?year=${month.slice(0, 4)}`), page.getByTestId("plan-import-charges").click()]);
    await expect(page).toHaveTitle("Outlook - fi-fore");
  });

  test("Undo removes exactly the imported items, and a second import of the same file adds nothing", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const tag = `${Date.now()}`;
    const csv = planCsv(tag, getCurrentMonth());
    await page.goto("/api/forecasts/import");

    await previewPlan(page, csv);
    await acceptPlan(page, 3);
    await expect(page.getByTestId("undo-notice")).toHaveCount(1);
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("plan-import-undone")).toHaveText("Removed the 3 plan items this import added.");

    await page.goto("/api/forecasts");
    await expect(page.getByText(`Rent ${tag}`)).toHaveCount(0);

    await page.goto("/api/forecasts/import");
    await previewPlan(page, csv);
    await acceptPlan(page, 3);
    await page.goto("/api/forecasts/import");
    await previewPlan(page, csv);
    await expect(page.getByTestId("plan-import-summary")).toHaveText("No new plan items in this file.");
    await expect(page.getByTestId("plan-import-duplicates")).toContainText("Row 2: Already in your plan");
    await expect(page.getByRole("button", { name: /^Add \d+ plan items?$/ })).toHaveCount(0);
  });

  test("first run offers the import before any bank, then leads on to connecting one", async ({ page }) => {
    const tag = `${Date.now()}`;
    await page.goto("/first-run");
    await Promise.all([
      page.waitForURL("**/api/forecasts/import?from=first-run"),
      page.getByTestId("first-run-plan-import-link").click(),
    ]);

    await previewPlan(page, planCsv(tag, getCurrentMonth()));
    await acceptPlan(page, 3);

    await expect(page.getByRole("link", { name: "Connect your bank next" })).toHaveAttribute("href", "/first-run/connect");
  });

  test("a file that is not a plan says what the import reads, and a server error lands in the page", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/forecasts/import");

    await previewPlan(page, Buffer.from("Date,Description,Amount\n2026-10-01,COFFEE,-4.50\n"));
    await expect(page.getByTestId("plan-import-problem")).toContainText("Frequency");

    await withHtmxSwap(page, () => page.getByRole("button", { name: "Choose another file" }).click());
    await page.route("**/api/forecasts/import/preview", (route) => route.fulfill({ status: 400, contentType: "text/html", body: '<div class="alert alert-error" role="alert">Choose a CSV file first.</div>' }));
    await page.getByLabel("Your plan, saved as CSV").setInputFiles({ name: "plan.csv", mimeType: "text/csv", buffer: Buffer.from("x") });
    await Promise.all([
      page.waitForResponse("**/api/forecasts/import/preview"),
      page.getByRole("button", { name: "Show what's in it" }).click(),
    ]);
    await expect(page.getByTestId("plan-import-error")).toHaveText("Choose a CSV file first.");
  });

  test("controller binds once: no inline handlers, one Undo after a swap", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/forecasts/import");
    await expect(page.locator("[data-testid=plan-import] [onclick], [data-testid=plan-import] [onchange]")).toHaveCount(0);
    await page.evaluate(() => (window as unknown as { PlanImportController: { init(): void } }).PlanImportController.init());

    await previewPlan(page, planCsv(`${Date.now()}`, getCurrentMonth()));
    await acceptPlan(page, 3);
    await page.evaluate(() => (window as unknown as { PlanImportController: { init(): void } }).PlanImportController.init());

    await expect(page.getByTestId("undo-notice")).toHaveCount(1);
  });
});
