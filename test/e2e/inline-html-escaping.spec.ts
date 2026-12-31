import { test, expect, Page } from "./fixtures";

// #825: a string from a server error, an import or a stored note must never run as markup.
type Probe = Window & {
  __pwned?: number;
};

const PAYLOAD = "<img src=x onerror=window.__pwned=1>";

async function createEscapingAccount(page: Page): Promise<number> {
  const created = await page.request.post("/api/accounts", {
    data: { name: "Escaping check", account_type: "cash" },
  });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId;
}

test.describe("An account's statements render server strings as text (#825, #2470)", () => {
  test("an error message from the server stays text", async ({ page }) => {
    const id = await createEscapingAccount(page);
    await page.goto(`/api/accounts/${id}`);
    await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
    await page.route("**/api/statement-balances", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 400, json: { success: false, message: PAYLOAD } })
        : route.continue(),
    );

    await page.getByTestId("statement-add").click();
    await page.locator("#statementDate").fill("2026-01-31");
    await page.locator("#statementBalance").fill("10");
    await page.getByTestId("statement-submit").click();

    const message = page.locator("#statementModal .alert-error");
    await expect(message).toHaveText(PAYLOAD);
    await expect(page.locator("#statementModal img")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Probe).__pwned)).toBeUndefined();
  });

  test("a stored statement note stays text in the list, and through Delete and Undo", async ({ page }) => {
    const id = await createEscapingAccount(page);
    const added = await page.request.post("/api/statement-balances", {
      data: { account_id: id, statement_date: "2026-01-31", balance: 5, notes: PAYLOAD },
    });
    expect(added.ok()).toBeTruthy();
    await page.goto(`/api/accounts/${id}`);

    const statement = page.getByTestId("account-statement");
    await expect(statement).toContainText(PAYLOAD);
    await expect(page.locator("#account-statements img")).toHaveCount(0);

    await statement.getByTestId("statement-delete").click();
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(statement).toContainText(PAYLOAD);
    await expect(page.locator("#account-statements img")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Probe).__pwned)).toBeUndefined();
  });
});

test("a what-if line whose name carries a quote and markup stays text through Delete and Undo (#825, #2466)", async ({ page }) => {
  const title = `x');window.__pwned=1;//${PAYLOAD}`;
  const scenario = await (
    await page.request.post("/api/scenarios", {
      data: { name: "Escaping", start_month: "2027-01", items: [{ category: "Groceries", title, amount: -5, frequency: "monthly", target_month: "2027-01" }] },
    })
  ).json();

  await page.goto(`/api/scenarios?compare=${scenario.id}`);
  const row = page.locator('[data-state="what-if-line"]').first();
  await expect(row).toContainText(title);
  await row.getByRole("button", { name: /Other actions/ }).click();
  await Promise.all([page.waitForResponse((r) => r.request().method() === "DELETE"), row.getByTestId("plan-delete").click()]);

  await expect(page.getByTestId("undo-notice")).toContainText(`Deleted ${title}.`);
  expect(await page.evaluate(() => (window as unknown as Probe).__pwned)).toBeUndefined();
});
