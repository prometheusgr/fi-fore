import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, deleteForecast, getCurrentMonth, getPreviousMonth } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";
import { CARD_PAYMENT_DAY, nextPaymentReading } from "./helpers/card-payment";

// #2471: Credit View is the card's own page under Accounts: one reading, a two-series chart, this month by category, Plan this payment.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const CHECKING = "E2E Card Checking";
const CARD = "E2E Card Visa";
const CATEGORY = "E2E-2471-Groceries";

async function createAccount(page: Page, name: string, account_type: "cash" | "credit"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId as number;
}

async function payCard(page: Page, date: string): Promise<void> {
  const out = await createTransaction(page, { date, account: CHECKING, description: "Card payment", amount: -300 });
  const into = await createTransaction(page, { date, account: CARD, description: "Payment thank you", amount: 300 });
  const paired = await page.request.post("/api/transfers/pair", { data: { first_transaction_id: out.id, second_transaction_id: into.id } });
  expect(paired.ok()).toBeTruthy();
}

async function seedCard(page: Page): Promise<number> {
  await createAccount(page, CHECKING, "cash");
  const cardId = await createAccount(page, CARD, "credit");
  await createCategory(page, CATEGORY);
  let month = getCurrentMonth();
  for (let i = 0; i < 3; i++) {
    month = getPreviousMonth(month);
    await createTransaction(page, { date: `${month}-10`, account: CARD, description: "Old groceries", amount: -300, category: CATEGORY });
    await payCard(page, `${month}-${CARD_PAYMENT_DAY}`);
  }
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: CARD, description: "Groceries", amount: -80, category: CATEGORY });
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: CARD, description: "Bookshop", amount: -40 });
  return cardId;
}

async function openCard(page: Page, cardId: number): Promise<void> {
  await page.goto(`/api/accounts/${cardId}`);
  await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
}

test.describe("A card's page takes over Credit View (#2471)", () => {
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds.splice(0)) await deleteForecast(page, id);
  });

  test.describe("at 1280", () => {
    test.use({ viewport: DESKTOP });

    test("one reading says the next payment once; chart, categories and Plan this payment, no pickers", async ({ page }) => {
      const cardId = await seedCard(page);
      await openCard(page, cardId);

      const reading = page.getByTestId("account-reading");
      await expect(reading).toContainText(/^You owe \$[\d,.]+\. The /);
      await expect(reading).toContainText(nextPaymentReading({ from: CHECKING }));
      const amount = (await reading.innerText()).match(/about (\$[\d,.]+)/)![1];
      const main = await page.locator("#main").innerText();
      expect(main.match(/around \w{3} \d+/g)).toHaveLength(1);
      // A late payment is the whole debt, so the page shows that figure for the debt too.
      const owed = main.match(/You owe (\$[\d,.]+)\./)![1];
      if (amount !== owed) expect(main.split(amount)).toHaveLength(2);

      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.getByRole("img", { name: /^Spent and paid by month:/ })).toBeVisible();
      await expect(page.getByTestId("card-chart").locator("rect.is-spent").first()).toBeAttached();
      await expect(page.getByTestId("card-chart").locator("rect.is-paid").first()).toBeAttached();
      await expect(page.getByTestId("card-chart").locator("rect.is-plan").first()).toBeAttached();
      await expect(page.getByTestId("card-chart-legend")).toHaveText(/Spent\s*Paid\s*Planned/);

      const categories = page.getByTestId("card-category");
      await expect(categories).toHaveCount(2);
      await expect(categories.first()).toContainText(CATEGORY);
      await expect(categories.first()).toContainText("$80.00");
      for (const bucket of await categories.evaluateAll((items) => items.map((li) => (li as HTMLElement).dataset.bucket))) {
        expect(["needs", "wants", "savings", "other"]).toContain(bucket);
      }
      expect(await page.getByTestId("card-categories").innerText()).not.toContain("-$");

      await expect(page.getByTestId("account-page").locator(".btn-primary:visible")).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Plan this payment" })).toHaveClass(/btn-primary/);
      await expect(page.locator("#main select:visible")).toHaveCount(0);
    });

    test("Plan this payment saves a one-time cash item tied to this card (#1908), and the reading names it as planned by hand", async ({ page }) => {
      const cardId = await seedCard(page);
      await openCard(page, cardId);
      const posts: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/api/forecast/items")) posts.push(r.url());
      });

      await page.getByRole("button", { name: "Plan this payment" }).click();
      const modal = page.getByTestId("forecast-modal");
      await expect(modal.getByRole("heading", { name: "Add plan item" })).toBeVisible();
      await expect(modal.getByLabel("Frequency *")).toHaveValue("once");
      await expect(modal.getByLabel("Account type *")).toHaveValue("cash");
      await expect(modal.getByLabel("Transaction matching text")).toHaveValue(`Credit Card Payment, ${CARD}`);
      await expect(modal.getByLabel("Amount *")).toHaveValue(/^-\d+\.\d{2}$/);

      await modal.getByLabel("Category *").selectOption(CATEGORY);
      await modal.getByLabel("Amount *").fill("-250");
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
        modal.getByRole("button", { name: "Save" }).click(),
      ]);
      expect(response.ok()).toBe(true);
      const body = await response.json();
      forecastIds.push(body.data.item?.id ?? body.data.id);
      expect(body.data.item.card_account_id).toBe(cardId);

      await expect(modal).toBeHidden();
      await expect(page.getByTestId("accounts-message")).toBeVisible();
      await expect(page.getByTestId("account-reading")).toContainText("The next payment, $250.00, is the one you planned by hand for");
      await expect(page.getByRole("button", { name: "Plan this payment" })).toBeFocused();
      expect(posts).toHaveLength(1);
      await expect(page.locator("[onclick], [onchange], [onsubmit], [oninput]")).toHaveCount(0);
    });

    test("the old Credit View links land on the card's page, or Accounts with no card", async ({ page }) => {
      await page.goto("/api/credit-spending");
      await expect(page).toHaveURL(/\/api\/accounts$/);

      const cardId = await seedCard(page);
      await page.goto("/api/credit-spending");
      await expect(page).toHaveURL(new RegExp(`/api/accounts/${cardId}$`));
      await page.goto(`/api/accounts/credit?card=${cardId}`);
      await expect(page).toHaveURL(new RegExp(`/api/accounts/${cardId}$`));
      await expect(page.getByTestId("account-card")).toBeVisible();
      await expect(page.locator('a[href*="credit-spending"], a[href*="/accounts/credit"]')).toHaveCount(0);
    });

    test("Create plan item on Days still opens the shared form after a card's page", async ({ page }) => {
      const cardId = await seedCard(page);
      const description = `E2E-CardThenDays-${Date.now()}`;
      await createTransaction(page, { date: `${getCurrentMonth()}-14`, description, amount: -42, category: CATEGORY });

      await openCard(page, cardId);
      await withHtmxSwap(page, () => page.getByTestId("nav-item-days").first().click());

      const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
      await chooseOther(row, "Create plan item");
      const modal = page.getByTestId("forecast-modal");
      await expect(modal.getByRole("heading", { name: "Create plan item" })).toBeVisible();
      await expect(modal.getByLabel("Transaction matching text")).toHaveValue(description);
    });
  });

  test.describe("at 390", () => {
    test.use({ viewport: PHONE });

    test("stays within the screen, chart and categories stacked, Plan this payment in reach (#2448)", async ({ page }) => {
      const cardId = await seedCard(page);
      await openCard(page, cardId);

      await expect(page.getByTestId("card-chart")).toBeVisible();
      await expect(page.getByRole("button", { name: "Plan this payment" })).toBeVisible();
      const chart = await page.getByTestId("card-chart").boundingBox();
      const list = await page.getByTestId("card-categories").boundingBox();
      expect(list!.y).toBeGreaterThan(chart!.y + chart!.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
    });
  });
});
