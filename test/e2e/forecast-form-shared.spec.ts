import { test, expect } from "./fixtures";
import { planRowAction } from "./helpers/planItems";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

// #1564: one forecast form for Add, Edit and Create-from-transaction.

const monthLabel = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", { year: "numeric", month: "short" });
};

const dayLabel = (date: string) => {
  const [year, m, d] = date.split("-").map(Number);
  return new Date(year, m - 1, d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
};

const stampOf = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

test.describe("Shared forecast form (#1564)", () => {
  const current = getCurrentMonth();
  const lastMonth = getPreviousMonth(current);
  const twoMonthsAgo = getPreviousMonth(lastMonth);
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds.splice(0)) await deleteForecast(page, id);
  });

  test("the Transactions create dialog offers every field of the Forecast page dialog", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormShared-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-14`, description, amount: -30, category });

    await page.goto("/api/transactions");
    const row = page.getByTestId("txn-row").filter({ hasText: description });
    await chooseOther(row, "Create plan item");

    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByRole("heading", { name: "Create plan item" })).toBeVisible();
    for (const group of ["Category", "Amount and frequency", "Timing", "Matching"]) {
      await expect(modal.getByRole("group", { name: group })).toBeVisible();
    }
    await modal.getByLabel("Frequency *").selectOption({ label: "Every few months" });
    await expect(modal.getByLabel("Repeats every (months) *")).toBeVisible();
    await expect(modal.getByLabel("End month")).toBeVisible();
    await expect(modal.getByLabel("Plan item type *")).toBeVisible();
    await expect(modal.getByLabel("Account type *")).toBeVisible();
    await expect(modal.getByLabel("Transaction matching text")).toHaveValue(description);
  });

  test("a Days row creates an every-2-months forecast matched to its transaction", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormEveryN-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-09`, description, amount: -80, category });

    await page.goto(`/days?month=${current}`);
    const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
    await chooseOther(row, "Create plan item");

    const modal = page.locator("#forecast-modal");
    await modal.getByLabel("Frequency *").selectOption({ label: "Every few months" });
    await modal.getByLabel("Repeats every (months) *").fill("2");
    await modal.getByLabel("First month *").fill(current);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Create plan item" }).click(),
    ]);
    const body = await response.json();
    forecastIds.push(body.data.item.id);
    expect(body.data.item.interval_months).toBe(2);
    expect(body.data.matched).toBe(true);
    await expect(page.getByTestId("forecast-created-notice")).toBeVisible();
  });

  test("Edit shows first seen, the suggested start, last charge against the new amount and the average", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `Iron Gym ${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, {
      category,
      amount: -42.5,
      frequency: "monthly",
      target_month: current,
      notes: description,
      account_type: "cash",
      forecast_type: "transaction",
    });
    forecastIds.push(forecast.id);
    for (const month of [twoMonthsAgo, lastMonth, current]) {
      const transaction = await createTransaction(page, { date: `${month}-03`, description, amount: -42.5, category });
      if (month !== twoMonthsAgo) {
        await createMatch(page, { forecastItemId: forecast.id, transactionId: transaction.id, forecastMonth: month });
      }
    }

    await page.goto(`/api/forecasts?category=${encodeURIComponent(category)}`);
    // #1578: the history response carries the start evidence, so opening Edit scans history once.
    const suggestionRequests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/forecast/start-suggestion")) suggestionRequests.push(r.url());
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/forecast/items/${forecast.id}/history`)),
      planRowAction(page, "Edit", category),
    ]);

    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByRole("heading", { name: "Edit plan item" })).toBeVisible();
    await expect(modal.getByTestId("forecast-first-seen")).toHaveText(`First seen ${dayLabel(`${twoMonthsAgo}-03`)}`);

    const evidence = modal.getByTestId("forecast-start-evidence");
    await expect(evidence).toContainText(`Suggested start ${monthLabel(twoMonthsAgo)}, from 3 past charges`);
    expect(suggestionRequests).toHaveLength(0);
    const start = modal.getByLabel("Starting month");
    await expect(start).toHaveValue(current);
    await evidence.getByRole("button", { name: `Start ${monthLabel(twoMonthsAgo)}` }).click();
    await expect(start).toHaveValue(twoMonthsAgo);
    await expect(evidence.getByRole("button")).toHaveCount(0);

    const helper = modal.getByTestId("forecast-amount-helper");
    await modal.getByLabel("Amount *").fill("-50");
    await expect(helper.getByTestId("forecast-last-charge")).toContainText(
      `Last charge -$42.50 on ${dayLabel(`${current}-03`)} · new -$50.00, $7.50 more`,
    );
    await expect(helper.getByTestId("forecast-average")).toContainText("Average of the last 2 charges -$42.50");
    await modal.getByLabel("Amount *").fill("42.5");
    await expect(helper.getByTestId("forecast-last-charge")).toContainText("new $42.50, the same size, opposite sign");
    await helper.getByRole("button", { name: "Use average" }).click();
    await expect(modal.getByLabel("Amount *")).toHaveValue("-42.50");

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(`/api/forecast/items/${forecast.id}`) && r.request().method() === "PUT"),
      modal.getByRole("button", { name: "Save changes" }).click(),
    ]);
    const body = await response.json();
    expect(body.data.item.target_month).toBe(twoMonthsAgo);
    expect(body.data.item.amount).toBe(-42.5);
  });

  test("Escape in the category filter only clears it, and the next open lists every category", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormFilter-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-14`, description, amount: -30, category });

    await page.goto("/api/transactions");
    const opener = () => chooseOther(page.getByTestId("txn-row").filter({ hasText: description }), "Create plan item");
    await opener();
    const modal = page.getByTestId("forecast-modal");
    const filter = modal.getByTestId("select-search-input");
    const visibleOptions = () =>
      modal.locator("#forecast-category option").evaluateAll((options) => options.filter((o) => !(o as HTMLOptionElement).hidden).length);
    const allOptions = await visibleOptions();

    await filter.fill("zzz-no-such-category");
    await filter.press("Escape");
    await expect(modal).toHaveClass(/active/);

    await filter.fill("zzz-no-such-category");
    await modal.getByRole("button", { name: "Cancel" }).click();
    await opener();
    await expect(modal).toHaveClass(/active/);
    expect(await visibleOptions()).toBe(allOptions);
  });

  test("a save that lands after the dialog was closed and reopened leaves the new dialog alone", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormLate-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-14`, description, amount: -30, category });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/forecast/items", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await held;
      await route.continue();
    });

    await page.goto("/api/transactions");
    const opener = () => chooseOther(page.getByTestId("txn-row").filter({ hasText: description }), "Create plan item");
    await opener();
    const modal = page.getByTestId("forecast-modal");
    const posted = page.waitForRequest((r) => r.url().endsWith("/api/forecast/items") && r.method() === "POST");
    await modal.getByRole("button", { name: "Create plan item" }).click();
    await posted;
    await page.keyboard.press("Escape");
    await expect(modal).not.toHaveClass(/active/);

    await opener();
    await modal.getByLabel("Transaction matching text").fill("typed after reopening");
    const response = page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST");
    release();
    const body = await (await response).json();
    forecastIds.push(body.data.item.id);
    // The late response is handled after its body is read; give that a tick before checking.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await expect(modal).toHaveClass(/active/);
    await expect(modal.getByLabel("Transaction matching text")).toHaveValue("typed after reopening");
  });

  test("closing while Save waits on the start suggestion sends nothing", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormWait-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-14`, description, amount: -30, category });

    await page.goto("/api/transactions");
    const opener = () => chooseOther(page.getByTestId("txn-row").filter({ hasText: description }), "Create plan item");
    await opener();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toHaveClass(/active/);

    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/forecast/start-suggestion*", async (route) => {
      await held;
      await route.continue();
    });
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/forecast/items") && r.method() === "POST") posts.push(r.url());
    });
    const suggesting = page.waitForRequest((r) => r.url().includes("/api/forecast/start-suggestion"));
    await modal.getByLabel("Amount *").fill("-31");
    await modal.getByLabel("Amount *").blur();
    await suggesting;
    await modal.getByRole("button", { name: "Create plan item" }).click();
    await page.keyboard.press("Escape");
    await expect(modal).not.toHaveClass(/active/);

    const answered = page.waitForResponse((r) => r.url().includes("/api/forecast/start-suggestion"));
    release();
    await answered;
    // The held save resumes after the suggestion; give it a tick to show whether it posts.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(posts).toHaveLength(0);
  });

  test("a save still shows its result when the dialog was closed while it was sent", async ({ page }) => {
    const stamp = stampOf();
    const category = `E2E-FFS-${stamp}`;
    const description = `E2E-FormClosed-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${current}-09`, description, amount: -44, category });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/forecast/items", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await held;
      await route.continue();
    });

    await page.goto(`/days?month=${current}`);
    const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
    await chooseOther(row, "Create plan item");
    const modal = page.locator("#forecast-modal");
    const posted = page.waitForRequest((r) => r.url().endsWith("/api/forecast/items") && r.method() === "POST");
    await modal.getByRole("button", { name: "Create plan item" }).click();
    await posted;
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();

    const response = page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST");
    release();
    forecastIds.push((await (await response).json()).data.item.id);
    await expect(page.getByTestId("forecast-created-notice")).toBeVisible();
  });
});

