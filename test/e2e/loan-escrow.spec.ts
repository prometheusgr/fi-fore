import { test, expect } from "./fixtures";
import { accountRow, accountRowAction } from "./helpers/accounts";

// #2772: escrow set on a loan must persist through the edit dialog.

const DESKTOP = { width: 1280, height: 900 };

test.describe("Loan escrow round-trip (#2772)", () => {
  test.use({ viewport: DESKTOP });

  test("escrow set on create persists and shows in the edit dialog", async ({ page }) => {
    await page.goto("/api/accounts");
    await page.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("button", { name: "Add manually" }).click();
    await expect(page.locator("#accountModal")).toHaveClass(/active/);

    await page.locator('input[name="account_type"][value="loan"]').check();
    await page.locator("#accountName").fill("E2E Escrow Mortgage");
    await page.getByTestId("loan-escrow").fill("518.93");
    await page.getByLabel("Interest rate (% a year)").fill("6.5");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/accounts") && r.request().method() === "POST" && r.status() === 201),
      page.locator("#saveButton").click(),
    ]);

    await expect(accountRow(page, "E2E Escrow Mortgage")).toBeVisible();

    await accountRowAction(page, "E2E Escrow Mortgage", "Edit");
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.getByTestId("loan-escrow")).toHaveValue("518.93");
  });

  test("escrow set on edit persists after save", async ({ page }) => {
    const response = await page.request.post("/api/accounts", {
      data: { name: "E2E Edit Escrow", account_type: "loan", annual_rate: "5" },
    });
    expect(response.ok()).toBeTruthy();

    await page.goto("/api/accounts");
    await expect(accountRow(page, "E2E Edit Escrow")).toBeVisible();

    await accountRowAction(page, "E2E Edit Escrow", "Edit");
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.getByTestId("loan-escrow")).toHaveValue("");

    await page.getByTestId("loan-escrow").fill("350");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/accounts/") && r.request().method() === "PUT"),
      page.locator("#saveButton").click(),
    ]);

    await accountRowAction(page, "E2E Edit Escrow", "Edit");
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.getByTestId("loan-escrow")).toHaveValue("350");
  });
});
