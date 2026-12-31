import { test, expect } from "./fixtures";
import { createTransaction, seedOnboardedHousehold } from "./helpers/test-data";

/** #1641: opening Days, Home, Month or a card's page leaves the DevTools console free of debug output. */

const STAMP = Date.now();
const DEBUG_TYPES = new Set(["log", "info", "debug"]);

test.describe("Browser console stays free of debug output", () => {
  test("Home, Days, Month and a card's page log nothing", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const account = `E2E-CONSOLE-VISA-${STAMP}`;
    const accountRes = await page.request.post("/api/accounts", { data: { name: account, account_type: "credit" } });
    expect(accountRes.ok()).toBeTruthy();
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
    await createTransaction(page, { date, account, description: `E2E-CONSOLE-${STAMP}`, amount: -42 });

    const debugMessages: string[] = [];
    page.on("console", (message) => {
      if (DEBUG_TYPES.has(message.type())) debugMessages.push(`${page.url()}: ${message.text()}`);
    });

    await page.goto("/home");
    await page.goto("/days");
    await page.goto("/api/month");
    await page.locator('[data-controller="month-trends"]').waitFor();
    await page.goto("/api/accounts/credit");
    await expect(page.getByTestId("card-chart")).toBeVisible();

    expect(debugMessages).toEqual([]);
  });
});
