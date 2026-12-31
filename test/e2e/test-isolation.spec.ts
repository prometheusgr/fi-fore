import { test, expect } from "./fixtures";

/**
 * Regression guard for #696: every test starts from the empty snapshot, not
 * from whatever an earlier test in the same worker left in its database.
 *
 * Serial mode pins both tests to one worker, so before the fix the second one
 * saw the first one's account in the worker database.
 */

test.describe.configure({ mode: "serial" });

test.describe("Each test starts from the empty snapshot (#696)", () => {
  test("a test can create an account", async ({ page }) => {
    const name = `Isolation ${Date.now()}`;
    const created = await page.request.post("/api/accounts", {
      data: { name, account_type: "cash" },
    });
    expect(created.ok()).toBeTruthy();

    await page.goto("/api/accounts");
    await expect(page.getByTestId("account-row").filter({ hasText: name })).toBeVisible();
  });

  test("the next test sees no account from the previous one", async ({
    page,
  }) => {
    await page.goto("/api/accounts");

    await expect(page.getByTestId("account-row").filter({ hasText: /Isolation \d+/ })).toHaveCount(0);
  });
});
