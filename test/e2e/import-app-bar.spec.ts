import { test, expect } from "./fixtures";
import { seedImportAccount } from "./helpers/import";

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 800 },
  { name: "390", width: 390, height: 844 },
];

test.describe("Import shows the blue app bar (#2516)", () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`at ${viewport.name}`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });

      test("the Import page has navigation and one h1", async ({ page }) => {
        await seedImportAccount(page);
        await page.goto("/api/import");
        await expect(page.getByTestId("import-step-file")).toBeVisible();
        await expect(page.getByTestId("page-name")).toHaveText("Import");
        await expect(page.locator("h1")).toHaveCount(1);
      });

      test("the Import window has the app bar, one h1 and a brand that is not a link", async ({ page }) => {
        await seedImportAccount(page);
        await page.goto("/api/import?standalone=true");
        await expect(page.getByTestId("import-step-file")).toBeVisible();
        await expect(page.getByTestId("app-bar")).toBeVisible();
        await expect(page.locator("h1")).toHaveCount(1);
        await expect(page.locator("h1")).toHaveText("Import");
        await expect(page.getByTestId("app-bar-brand")).not.toHaveAttribute("href", /.*/);
        await expect(page.getByTestId("nav-bar")).toHaveCount(0);
      });
    });
  }
});
