import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #1250: every screen shows an error in the one shared .alert-error, on the danger status tokens.

const DANGER = "rgb(198, 40, 40)";
const DANGER_TINT = "rgb(253, 236, 237)";

test.describe("Status colors (#1250)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("Backup outside the desktop app shows its error as .alert-error", async ({ page }) => {
    await page.goto("/api/backup");
    await page.getByRole("button", { name: "Save Backup…" }).click();

    const status = page.getByTestId("backup-status");
    await expect(status).toHaveClass(/\balert-error\b/);
    await expect(status).toContainText("File dialog not available");
    await expect(status).toHaveCSS("color", DANGER);
    await expect(status).toHaveCSS("background-color", DANGER_TINT);
  });

  test("a primary button is white on the accent", async ({ page }) => {
    await page.goto("/api/backup");
    const button = page.getByRole("button", { name: "Save Backup…" });
    await expect(button).toHaveCSS("background-color", "rgb(25, 118, 210)");
    await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
  });
});
