import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { planRowAction } from "./helpers/planItems";
import { createCategory, createForecast, getCurrentMonth } from "./helpers/test-data";

// #2731: the plan form says which card a cash item pays and lets the household pick or clear it.

const CATEGORY = "E2E-2731-Bills";
const CARD = "E2E 2731 Visa";

async function createAccount(page: Page, name: string, account_type: "cash" | "credit"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId as number;
}

async function openAdd(page: Page) {
  await page.goto("/api/forecasts");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")), page.getByRole("button", { name: "+ Add plan item" }).click()]);
  return page.getByTestId("forecast-modal");
}

async function openEdit(page: Page, text: string) {
  await page.goto("/api/forecasts");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")), planRowAction(page, "Edit", text)]);
  return page.getByTestId("forecast-modal");
}

test.describe("Pays card in the plan form (#2731)", () => {
  test("a cash expense typed in the form is saved for a card; the field shows only for cash going out", async ({ page }) => {
    await createAccount(page, "E2E 2731 Checking", "cash");
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);

    const modal = await openAdd(page);
    const paysCard = modal.getByLabel("Pays card");
    await modal.getByLabel("Category *").selectOption(CATEGORY);
    await expect(paysCard).toBeHidden();
    await modal.getByLabel("Amount *").fill("0");
    await expect(paysCard).toBeHidden();
    await modal.getByLabel("Amount *").fill("-400");
    await expect(paysCard).toBeVisible();
    await expect(paysCard).toHaveValue("");
    await expect(paysCard.locator("option")).toHaveText(["None", CARD]);

    await modal.getByLabel("Account type *").selectOption("credit");
    await expect(paysCard).toBeHidden();
    await modal.getByLabel("Account type *").selectOption("cash");
    await modal.getByLabel("Amount *").fill("400");
    await expect(paysCard).toBeHidden();
    await modal.getByLabel("Amount *").fill("-400");

    await paysCard.selectOption({ label: CARD });
    await modal.getByLabel("Name", { exact: true }).fill("Visa bill");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);
    expect((await response.json()).data.item.card_account_id).toBe(cardId);
    await expect(page.locator("[onclick], [onchange], [onsubmit], [oninput]")).toHaveCount(0);
  });

  test("Edit shows the item's card and can clear it", async ({ page }) => {
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);
    const created = await page.request.post("/api/forecast/items", {
      data: { category: CATEGORY, amount: -300, frequency: "monthly", target_month: getCurrentMonth(), title: "Card bill", notes: `Credit Card Payment, ${CARD}`, account_type: "cash", card_account_id: cardId },
    });
    expect(created.ok()).toBeTruthy();

    let modal = await openEdit(page, "Card bill");
    await expect(modal.getByLabel("Pays card")).toHaveValue(String(cardId));
    await modal.getByLabel("Pays card").selectOption({ label: "None" });
    const [response] = await Promise.all([
      page.waitForResponse((r) => /\/api\/forecast\/items\/\d+$/.test(r.url()) && r.request().method() === "PUT"),
      modal.getByRole("button", { name: "Save changes" }).click(),
    ]);
    expect(JSON.parse(response.request().postData() ?? "{}").card_account_id).toBe("");
    expect((await response.json()).data.item.card_account_id).toBeNull();

    modal = await openEdit(page, "Card bill");
    await expect(modal.getByLabel("Pays card")).toHaveValue("");
  });

  test("an older item read by its words opens on the card they name, follows new words, and a save leaves it to them", async ({ page }) => {
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);
    await createForecast(page, { category: CATEGORY, amount: -300, frequency: "monthly", target_month: getCurrentMonth(), notes: `Credit Card Payment, ${CARD}`, account_type: "cash" });

    const modal = await openEdit(page, `Credit Card Payment, ${CARD}`);
    await expect(modal.getByLabel("Pays card")).toHaveValue(String(cardId));
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")), modal.getByLabel("Transaction matching text").fill("Monthly bills").then(() => modal.getByLabel("Transaction matching text").blur())]);
    await expect(modal.getByLabel("Pays card")).toHaveValue("");
    const [response] = await Promise.all([
      page.waitForResponse((r) => /\/api\/forecast\/items\/\d+$/.test(r.url()) && r.request().method() === "PUT"),
      modal.getByRole("button", { name: "Save changes" }).click(),
    ]);
    expect(JSON.parse(response.request().postData() ?? "{}")).not.toHaveProperty("card_account_id");
    expect((await response.json()).data.item.card_chosen).toBe(0);
  });

  test("a new item's words pick its card until the household picks one, and leave it to them", async ({ page }) => {
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);

    const modal = await openAdd(page);
    await modal.getByLabel("Category *").selectOption(CATEGORY);
    await modal.getByLabel("Amount *").fill("-400");
    await expect(modal.getByLabel("Pays card")).toHaveValue("");
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")), modal.getByLabel("Transaction matching text").fill("Credit Card Payment").then(() => modal.getByLabel("Transaction matching text").blur())]);
    await expect(modal.getByLabel("Pays card")).toHaveValue(String(cardId));
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);

    expect(JSON.parse(response.request().postData() ?? "{}")).not.toHaveProperty("card_account_id");
    expect((await response.json()).data.item.card_chosen).toBe(0);
  });

  test("an amount set by the form itself, not typed, still moves the field to what its words pay", async ({ page }) => {
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);
    await createForecast(page, { category: CATEGORY, amount: 300, frequency: "monthly", target_month: getCurrentMonth(), notes: `Credit Card Payment, ${CARD}`, account_type: "cash" });

    const modal = await openEdit(page, `Credit Card Payment, ${CARD}`);
    await expect(modal.getByLabel("Pays card")).toBeHidden();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")),
      page.evaluate(() => (window as unknown as { ForecastFormController: { useAmount: (amount: number) => void } }).ForecastFormController.useAmount(-300)),
    ]);

    await expect(modal.getByLabel("Pays card")).toHaveValue(String(cardId));
  });

  test("Update plan with All fields folded sends no card for a one-time line", async ({ page }) => {
    await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);
    const item = await createForecast(page, { category: CATEGORY, amount: -300, frequency: "once", target_month: getCurrentMonth(), notes: `Credit Card Payment, ${CARD}`, account_type: "cash" });
    await page.goto("/api/forecasts");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")),
      page.evaluate((id) => fetch(`/api/forecast/items/${id}`).then((r) => r.json()).then(({ data }) => (window as unknown as { ForecastFormController: { openUpdate: (item: unknown) => void } }).ForecastFormController.openUpdate(data.item)), item.id),
    ]);
    const modal = page.getByTestId("forecast-modal");
    await modal.locator("#update-plan-other").fill("320");
    const [response] = await Promise.all([
      page.waitForResponse((r) => /\/api\/forecast\/items\/\d+$/.test(r.url()) && r.request().method() === "PUT"),
      modal.locator('button[type="submit"]').click(),
    ]);

    expect(JSON.parse(response.request().postData() ?? "{}")).not.toHaveProperty("card_account_id");
  });

  test("a card picked and then hidden, by a switch to a credit item, is not sent", async ({ page }) => {
    await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);

    const modal = await openAdd(page);
    await modal.getByLabel("Category *").selectOption(CATEGORY);
    await modal.getByLabel("Amount *").fill("-400");
    await modal.getByLabel("Pays card").selectOption({ label: CARD });
    await modal.getByLabel("Account type *").selectOption("credit");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);

    expect(JSON.parse(response.request().postData() ?? "{}")).not.toHaveProperty("card_account_id");
    expect((await response.json()).data.item.card_chosen).toBe(0);
  });

  test("an older item whose words cover every card says so; left alone it sends no card, set to None it pays none", async ({ page }) => {
    await createAccount(page, CARD, "credit");
    await createAccount(page, "E2E 2731 Amex", "credit");
    await createCategory(page, CATEGORY);
    await createForecast(page, { category: CATEGORY, amount: -300, frequency: "monthly", target_month: getCurrentMonth(), notes: "Credit Card Payment", account_type: "cash" });
    const save = (modal: ReturnType<Page["getByTestId"]>) =>
      Promise.all([
        page.waitForResponse((r) => /\/api\/forecast\/items\/\d+$/.test(r.url()) && r.request().method() === "PUT"),
        modal.getByRole("button", { name: "Save changes" }).click(),
      ]).then(([response]) => JSON.parse(response.request().postData() ?? "{}"));

    let modal = await openEdit(page, "Credit Card Payment");
    await expect(modal.getByLabel("Pays card").locator("option:checked")).toHaveText("Every card, by its words");
    expect(await save(modal)).not.toHaveProperty("card_account_id");

    modal = await openEdit(page, "Credit Card Payment");
    await modal.getByLabel("Pays card").selectOption({ label: "None" });
    expect((await save(modal)).card_account_id).toBe("");

    modal = await openEdit(page, "Credit Card Payment");
    await expect(modal.getByLabel("Pays card")).toHaveValue("");
    await expect(modal.getByLabel("Pays card").locator("option")).toHaveText(["None", "E2E 2731 Amex", CARD]);
  });

  test("a card page's Plan this payment set to None saves an item that pays no card", async ({ page }) => {
    const cardId = await createAccount(page, CARD, "credit");
    await createCategory(page, CATEGORY);
    await page.goto(`/api/accounts/${cardId}`);

    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecast/card-choices")), page.getByRole("button", { name: "Plan this payment" }).click()]);
    const modal = page.getByTestId("forecast-modal");
    await expect(modal.getByLabel("Pays card")).toHaveValue(String(cardId));
    await modal.getByLabel("Category *").selectOption(CATEGORY);
    await modal.getByLabel("Amount *").fill("-250");
    await modal.getByLabel("Pays card").selectOption({ label: "None" });
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);

    expect(JSON.parse(response.request().postData() ?? "{}").card_account_id).toBe("");
    expect((await response.json()).data.item).toMatchObject({ card_account_id: null, card_chosen: 1 });
  });

  test("a household with no card never sees the field", async ({ page }) => {
    await createCategory(page, CATEGORY);

    const modal = await openAdd(page);
    await modal.getByLabel("Amount *").fill("-400");

    await expect(modal.getByLabel("Pays card")).toBeHidden();
  });
});
