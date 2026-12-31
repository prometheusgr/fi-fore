import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// #2501: Accounts counts what the household owns. Owned rows add and edit in place, Remove offers Undo, and the loan's page shows What it paid for.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

function thisMonth(): string {
  const day = new Date();
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
}

async function createAccount(page: Page, data: Record<string, unknown>): Promise<number> {
  const response = await page.request.post("/api/accounts", { data });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.accountId;
}

async function seed(page: Page): Promise<{ loan: number }> {
  await createAccount(page, { name: "Owned Checking", account_type: "cash" });
  const loan = await createAccount(page, { name: "Owned Home Loan", account_type: "loan", annual_rate: "5" });
  const response = await page.request.post("/api/statement-balances", { data: { account_id: loan, statement_date: `${thisMonth()}-01`, balance: -200000 } });
  expect(response.ok()).toBeTruthy();
  const deposit = await page.request.post("/api/transactions", { data: { date: `${thisMonth()}-02`, account: "Owned Checking", description: "PAYROLL", amount: 5000 } });
  expect(deposit.ok()).toBeTruthy();
  return { loan };
}

async function openAccounts(page: Page) {
  await page.goto("/api/accounts");
  await expect(page.getByTestId("accounts-page")).toHaveAttribute("data-bound", "true");
}

async function addThing(page: Page, kind: string, name: string, value: string, loan = "No loan") {
  const group = page.getByTestId("owned-group");
  await group.getByRole("button", { name: "Add something you own" }).click();
  const form = page.getByTestId("owned-add-form");
  await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
  await form.getByLabel("Kind").selectOption({ label: kind });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Value").fill(value);
  await form.getByLabel("Paid for by").selectOption({ label: loan });
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Add" }).click()]);
}

const ownedRow = (page: Page, name: string) => page.getByTestId("owned-row").filter({ has: page.locator(".account-row-title").getByText(name, { exact: true }) });

for (const [label, viewport] of [["1280", DESKTOP], ["390", PHONE]] as const) {
  test.describe(`What the household owns at ${label} (#2501)`, () => {
    test.use({ viewport });

    test("adds a home paid for by the loan and a car with no loan; net worth counts both", async ({ page }) => {
      await seed(page);
      await openAccounts(page);
      await expect(page.getByTestId("accounts-net-worth")).toHaveText("-$195,000");
      await expect(page.getByTestId("owned-empty")).toBeVisible();

      await addThing(page, "Home", "Our home", "410000", "Owned Home Loan");
      await addThing(page, "Car", "2019 hatchback", "9500");

      await expect(page.getByTestId("accounts-net-worth")).toHaveText("$224,500");
      await expect(page.getByTestId("accounts-owned-note")).toContainText("Money $5,000 and what you own $419,500, less $200,000 owed.");
      await expect(page.getByTestId("accounts-fact-owned")).toContainText("$419,500");
      const home = ownedRow(page, "Our home");
      await expect(home).toContainText("$410,000");
      await expect(home).toContainText("Owned Home Loan ›");
      await expect(home).toContainText("equity $210,000");
      await expect(ownedRow(page, "2019 hatchback")).toContainText("no loan");

      const note = await page.getByTestId("accounts-owned-note").boundingBox();
      expect(note!.height).toBeLessThan(80);
      const answer = await page.getByTestId("accounts-answer").boundingBox();
      const lastFact = await page.locator(".accounts-fact").last().boundingBox();
      expect(lastFact!.x + lastFact!.width).toBeLessThanOrEqual(answer!.x + answer!.width);
      const box = await page.getByTestId("owned-group").boundingBox();
      const width = await page.evaluate(() => document.documentElement.clientWidth);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test("edits a row in place; Cancel keeps it; Remove acts at once and Undo puts it back", async ({ page }) => {
      const dialogs: string[] = [];
      page.on("dialog", async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
      });
      await seed(page);
      await openAccounts(page);
      await addThing(page, "Car", "Old wagon", "9500");
      const row = ownedRow(page, "Old wagon");
      expect((await row.getByRole("button", { name: "Edit Old wagon" }).boundingBox())!.height).toBeGreaterThanOrEqual(viewport === PHONE ? 44 : 32);

      await row.getByRole("button", { name: "Edit Old wagon" }).click();
      const form = page.getByTestId(/owned-form-\d+/);
      await expect(form.getByLabel("Value")).toBeFocused();
      await form.getByLabel("Value").fill("1");
      await form.getByRole("button", { name: "Cancel" }).click();
      await expect(form).toBeHidden();
      await expect(row.getByRole("button", { name: "Edit Old wagon" })).toBeFocused();
      await expect(row).toContainText("$9,500");

      await row.getByRole("button", { name: "Edit Old wagon" }).click();
      await form.getByLabel("Value").fill("8000");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Save" }).click()]);
      await expect(ownedRow(page, "Old wagon")).toContainText("$8,000");

      await ownedRow(page, "Old wagon").getByRole("button", { name: "Edit Old wagon" }).click();
      await page.getByTestId(/owned-form-\d+/).getByRole("button", { name: "Remove" }).click();
      await expect(ownedRow(page, "Old wagon")).toHaveCount(0);
      const notice = page.getByTestId("undo-notice");
      await expect(notice).toContainText("Old wagon removed.");
      await notice.getByRole("button", { name: "Undo" }).click();
      await expect(ownedRow(page, "Old wagon")).toContainText("$8,000");
      expect(dialogs).toEqual([]);
    });

    test("Paid for by ends in + New loan: its name and rate show inline, and Save makes the loan and links it (#2690)", async ({ page }) => {
      await seed(page);
      await openAccounts(page);
      const group = page.getByTestId("owned-group");
      await group.getByRole("button", { name: "Add something you own" }).click();
      const form = page.getByTestId("owned-add-form");
      const paidFor = form.getByLabel("Paid for by");
      const options = await paidFor.locator("option").allTextContents();
      expect(options[options.length - 1]).toBe("+ New loan");

      const fields = form.getByTestId("owned-new-loan");
      await expect(fields).toBeHidden();
      await paidFor.selectOption({ label: "+ New loan" });
      await expect(fields).toBeVisible();
      await expect(form.getByLabel("Loan name")).toBeFocused();
      await paidFor.selectOption({ label: "Owned Home Loan" });
      await expect(fields).toBeHidden();
      await paidFor.selectOption({ label: "+ New loan" });
      await paidFor.selectOption({ label: "No loan" });
      await expect(fields).toBeHidden();

      await form.getByLabel("Name", { exact: true }).fill("Lake house");
      await form.getByLabel("Value").fill("300000");
      await paidFor.selectOption({ label: "+ New loan" });
      await form.getByRole("button", { name: "Add" }).click();
      await expect(page.getByTestId("owned-error")).toHaveCount(0);
      await expect(form.getByLabel("Loan name")).toBeFocused();

      await form.getByLabel("Loan name").fill("Lake mortgage");
      await form.getByLabel("Interest rate (% a year)").fill("4.5");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Add" }).click()]);
      const row = ownedRow(page, "Lake house");
      await expect(row).toContainText("Lake mortgage ›");

      await row.getByRole("button", { name: "Edit Lake house" }).click();
      const edit = page.getByTestId(/owned-form-\d+/);
      await expect(edit.getByTestId("owned-new-loan")).toBeHidden();
      await edit.getByLabel("Paid for by").selectOption({ label: "+ New loan" });
      await edit.getByLabel("Loan name").fill("Refinanced");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), edit.getByRole("button", { name: "Save" }).click()]);
      await expect(ownedRow(page, "Lake house")).toContainText("Refinanced ›");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    });

    test("a home's Purchased month seeds a 30-year term for + New loan and reads the payoff (#2695)", async ({ page }) => {
      await seed(page);
      await openAccounts(page);
      await page.getByTestId("owned-group").getByRole("button", { name: "Add something you own" }).click();
      const form = page.getByTestId("owned-add-form");
      const purchased = form.getByLabel("Purchased (optional)");
      await expect(purchased).toBeVisible();
      await form.getByLabel("Kind").selectOption({ label: "Car" });
      await expect(purchased).toBeHidden();
      await form.getByLabel("Kind").selectOption({ label: "Home" });
      await expect(purchased).toBeVisible();

      const term = form.getByLabel("Loan term");
      await form.getByLabel("Paid for by").selectOption({ label: "+ New loan" });
      await expect(term).toBeHidden();
      await purchased.fill("2018-06");
      await expect(term).toBeVisible();
      expect(await term.locator("option").allTextContents()).toEqual(["30 years", "25 years", "20 years", "15 years"]);
      await expect(term).toHaveValue("30");
      const payoff = form.getByTestId("owned-payoff");
      await expect(payoff).toHaveText("Purchased Jun 2018 + 30 years = paid off Jun 2048");
      await term.selectOption({ label: "15 years" });
      await expect(payoff).toHaveText("Purchased Jun 2018 + 15 years = paid off Jun 2033");
      await term.selectOption({ label: "30 years" });

      await form.getByLabel("Name", { exact: true }).fill("Starter home");
      await form.getByLabel("Value").fill("300000");
      await form.getByLabel("Loan name").fill("Starter mortgage");
      await form.getByLabel("Interest rate (% a year)").fill("4.5");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Add" }).click()]);

      const row = ownedRow(page, "Starter home");
      await row.getByRole("button", { name: "Edit Starter home" }).click();
      const edit = page.getByTestId(/owned-form-\d+/);
      await expect(edit.getByLabel("Purchased (optional)")).toHaveValue("2018-06");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    });

    test("a home's Address shows under its name with a Zillow link and no Redfin link; a car has none (#2693)", async ({ page }) => {
      await seed(page);
      await openAccounts(page);
      await page.getByTestId("owned-group").getByRole("button", { name: "Add something you own" }).click();
      const form = page.getByTestId("owned-add-form");
      const address = form.getByLabel("Address (optional)");
      await expect(address).toBeVisible();
      await form.getByLabel("Kind").selectOption({ label: "Car" });
      await expect(address).toBeHidden();
      await form.getByLabel("Kind").selectOption({ label: "Home" });
      await expect(address).toBeVisible();

      await form.getByLabel("Name", { exact: true }).fill("Elm home");
      await form.getByLabel("Value").fill("350000");
      await address.fill("12 Elm St #4 & Co, Austin TX");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Add" }).click()]);

      const row = ownedRow(page, "Elm home");
      await expect(row.getByText("12 Elm St #4 & Co, Austin TX")).toBeVisible();
      const zillow = row.getByRole("link", { name: /Zillow/ });
      await expect(row.getByRole("link", { name: /Redfin/ })).toHaveCount(0);
      await expect(zillow).toHaveAttribute("href", "https://www.zillow.com/homes/12-Elm-St-%234-%26-Co-Austin-TX_rb/");
      await expect(zillow).toHaveAttribute("target", "_blank");
      await expect(zillow).toHaveAttribute("rel", /noopener/);

      await row.getByRole("button", { name: "Edit Elm home" }).click();
      const edit = page.getByTestId(/owned-form-\d+/);
      await expect(edit.getByLabel("Address (optional)")).toHaveValue("12 Elm St #4 & Co, Austin TX");
      await edit.getByLabel("Address (optional)").fill("");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), edit.getByRole("button", { name: "Save" }).click()]);
      await expect(ownedRow(page, "Elm home").getByRole("link", { name: /Zillow/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    });

    test("a car's Year, Make and Model show under its name with KBB and Edmunds links; a home has none (#2694)", async ({ page }) => {
      await seed(page);
      await openAccounts(page);
      await page.getByTestId("owned-group").getByRole("button", { name: "Add something you own" }).click();
      const form = page.getByTestId("owned-add-form");
      const make = form.getByLabel("Make (optional)");
      await expect(make).toBeHidden();
      await form.getByLabel("Kind").selectOption({ label: "Car" });
      await expect(make).toBeVisible();
      await expect(form.getByLabel("Address (optional)")).toBeHidden();
      await form.getByLabel("Kind").selectOption({ label: "Home" });
      await expect(make).toBeHidden();
      await form.getByLabel("Kind").selectOption({ label: "Car" });
      await expect(form.getByTestId("owned-model-hint")).toContainText("as KBB lists it");

      await form.getByLabel("Name", { exact: true }).fill("Family car");
      await form.getByLabel("Value").fill("9000");
      await form.getByLabel("Year (optional)").fill("2019");
      await make.fill("Mercedes-Benz");
      await form.getByLabel("Model (optional)").fill("C-Class");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), form.getByRole("button", { name: "Add" }).click()]);

      const row = ownedRow(page, "Family car");
      await expect(row.getByText("2019 Mercedes-Benz C-Class")).toBeVisible();
      const kbb = row.getByRole("link", { name: /KBB/ });
      const edmunds = row.getByRole("link", { name: /Edmunds/ });
      await expect(kbb).toHaveAttribute("href", "https://www.kbb.com/mercedes-benz/c-class/2019/");
      await expect(edmunds).toHaveAttribute("href", "https://www.edmunds.com/mercedes-benz/c-class/2019/");
      for (const link of [kbb, edmunds]) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", /noopener/);
      }

      await row.getByRole("button", { name: "Edit Family car" }).click();
      const edit = page.getByTestId(/owned-form-\d+/);
      await expect(edit.getByLabel("Year (optional)")).toHaveValue("2019");
      await expect(edit.getByLabel("Make (optional)")).toHaveValue("Mercedes-Benz");
      await expect(edit.getByLabel("Model (optional)")).toHaveValue("C-Class");
      await expect(edit.getByLabel("Address (optional)")).toHaveCount(0);
      await edit.getByLabel("Make (optional)").fill("");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), edit.getByRole("button", { name: "Save" }).click()]);
      await expect(ownedRow(page, "Family car").getByRole("link", { name: /KBB/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    });

    test("the loan's page shows What it paid for with equity and the payoff; the row's loan link opens it", async ({ page }) => {
      const { loan } = await seed(page);
      await openAccounts(page);
      await addThing(page, "Home", "Our home", "410000", "Owned Home Loan");

      await ownedRow(page, "Our home").getByRole("link", { name: "Owned Home Loan ›" }).click();
      await expect(page).toHaveURL(new RegExp(`/api/accounts/${loan}$`));
      const card = page.locator('[data-testid^="paid-for-"]').filter({ hasText: "What it paid for" });
      await expect(card.getByRole("heading", { name: "What it paid for: Our home" })).toBeVisible();
      await expect(card).toContainText("$410,000");
      await expect(card.getByRole("img", { name: "Equity $210,000 of $410,000" })).toBeVisible();
      await expect(card).toContainText("Equity $210,000 (51%)");
      await expect(card).toContainText("Owed $200,000");
      await expect(card).toContainText("Add the loan's rate and payment to see when equity reaches the home's full value.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
    });
  });
}

test.describe("The sidebar follows what the household owns (#2736)", () => {
  test.use({ viewport: DESKTOP });

  test("adding, editing and removing a thing moves the sidebar's Owned and net worth without a reload", async ({ page }) => {
    await seed(page);
    await openAccounts(page);
    const sidebar = page.getByTestId("nav-account-summary");
    await expect(sidebar.getByTestId("account-summary-networth")).toContainText("-$195,000");
    await expect(sidebar.getByTestId("account-summary-group-owned")).toHaveCount(0);

    await addThing(page, "Car", "Sidebar wagon", "9500");
    await expect(sidebar.getByTestId("account-summary-group-owned")).toContainText("$9,500");
    await expect(sidebar.getByTestId("account-summary-networth")).toContainText("-$185,500");

    await ownedRow(page, "Sidebar wagon").getByRole("button", { name: "Edit Sidebar wagon" }).click();
    const form = page.getByTestId(/owned-form-\d+/);
    await form.getByLabel("Value").fill("8000");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(sidebar.getByTestId("account-summary-networth")).toContainText("-$187,000");

    await ownedRow(page, "Sidebar wagon").getByRole("button", { name: "Edit Sidebar wagon" }).click();
    await page.getByTestId(/owned-form-\d+/).getByRole("button", { name: "Remove" }).click();
    await expect(sidebar.getByTestId("account-summary-group-owned")).toHaveCount(0);
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(sidebar.getByTestId("account-summary-group-owned")).toContainText("$8,000");
  });
});

test.describe("Owned things and their loan (#2501)", () => {
  test.use({ viewport: DESKTOP });

  test("deleting the loan account leaves the home with No loan", async ({ page }) => {
    const { loan } = await seed(page);
    const added = await page.request.post("/api/owned-assets", { data: { kind: "home", name: "Kept home", value: "300000", value_month: thisMonth(), loan_account_id: String(loan) } });
    expect(added.ok()).toBeTruthy();
    expect((await page.request.delete(`/api/accounts/${loan}`)).ok()).toBeTruthy();

    await openAccounts(page);
    await expect(ownedRow(page, "Kept home")).toContainText("no loan");
  });

  test("the paid-for card's Edit lands on the row's form, open", async ({ page }) => {
    const { loan } = await seed(page);
    await page.request.post("/api/owned-assets", { data: { kind: "home", name: "Edit home", value: "300000", value_month: thisMonth(), loan_account_id: String(loan) } });
    await page.goto(`/api/accounts/${loan}`);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    const row = ownedRow(page, "Edit home");
    await expect(row.getByLabel("Value")).toBeFocused();
    await expect(page).toHaveURL(/\/api\/accounts$/);
    await row.getByLabel("Value").fill("310000");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/accounts") && r.request().method() === "GET"), row.getByRole("button", { name: "Save" }).click()]);
    await expect(ownedRow(page, "Edit home")).toContainText("$310,000");
    await expect(page.getByTestId(/owned-form-\d+/)).toBeHidden();
    await expect(ownedRow(page, "Edit home").getByRole("button", { name: "Edit Edit home" })).toBeFocused();
  });
});

async function seedShared(page: Page): Promise<number> {
  const { loan } = await seed(page);
  for (const [kind, name, value] of [["home", "Shared home", "300000"], ["car", "Shared car", "20000"]]) {
    const added = await page.request.post("/api/owned-assets", { data: { kind, name, value, value_month: thisMonth(), loan_account_id: String(loan) } });
    expect(added.ok()).toBeTruthy();
  }
  return loan;
}

test.describe("Two things paid for by one loan (#2614)", () => {
  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]] as const) {
    test.describe(label, () => {
      test.use({ viewport, hasTouch: label === "phone", isMobile: label === "phone" });

      test(`Accounts reads equity once for the group and the loan page shows one card (${label})`, async ({ page }) => {
        const loan = await seedShared(page);
        await openAccounts(page);
        const group = page.getByTestId(/owned-loan-group-\d+$/);
        await expect(group).toContainText("Shared home and Shared car");
        await expect(group).toContainText("worth $320,000 together");
        await expect(group).toContainText("equity $");
        await expect(ownedRow(page, "Shared home")).not.toContainText("equity");
        await expect(ownedRow(page, "Shared home")).toContainText("shared with Shared car");
        const box = await group.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);

        await page.goto(`/api/accounts/${loan}`);
        await expect(page.getByTestId(/^paid-for-\d+$/)).toHaveCount(1);
        await expect(page.getByRole("heading", { name: "What it paid for: Shared home and Shared car" })).toBeVisible();
      });
    });
  }
});
