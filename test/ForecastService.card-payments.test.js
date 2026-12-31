// The cash projection takes each card payment on its inferred day, from its source account (#1865).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const sinon = require("sinon");
const { addMonths, getCurrentDate } = require("../dist/utils/dateUtils");

// Pinned: a payment on the 25th reads overdue once the real clock passes it.
const TODAY = "2026-11-10";
const THIS_MONTH = TODAY.slice(0, 7);
const NEXT_MONTH = addMonths(THIS_MONTH, 1);
const LAST_MONTH = addMonths(THIS_MONTH, -1);

describe("ForecastService - inferred card payments in the cash projection (#1865)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let services;
  const ids = {};
  let clock;

  before(() => {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
  });

  after(() => clock.restore());

  async function addTx(account, date, amount, description = "Charge") {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, 'Shopping')",
      [date, ids[account], description, amount],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function paidFrom(from, to, date, amount = 300) {
    const out = await addTx(from, date, -amount, "Card payment");
    const into = await addTx(to, date, amount, "Card payment");
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  const projection = () => services.forecastService.getForecastProjection(3, THIS_MONTH);

  before(async () => {
    dbPath = getTestDatabasePath("forecast-card-payments");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await addAccount("Checking", "cash");
    await addAccount("Visa", "credit");
    for (let back = 4; back >= 1; back--) {
      await paidFrom("Checking", "Visa", `${addMonths(THIS_MONTH, -back)}-25`);
    }
    await addTx("Visa", `${LAST_MONTH}-25`, -50, "Same-day charge");
    await addTx("Visa", `${LAST_MONTH}-27`, -400);
    await addTx("Visa", `${THIS_MONTH}-01`, -250);
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  beforeEach(async () => {
    for (const item of await services.forecastService.getAllForecastItems()) {
      await services.forecastService.deleteForecastItem(item.id);
    }
    await services.forecastService.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", account_type: "cash" });
    await services.forecastService.createForecastItem({ category: "Shopping", amount: -600, frequency: "monthly", account_type: "credit" });
  });

  it("moves cash on the inferred 25th from Checking by what the card owes (same-day charges too) plus its plan still to come", async () => {
    const result = await projection();

    expect(result.cardPayments[0]).to.deep.equal({
      cardAccountId: ids.Visa,
      cardName: "Visa",
      sourceAccountId: ids.Checking,
      sourceAccountName: "Checking",
      month: THIS_MONTH,
      date: `${THIS_MONTH}-25`,
      amount: 1050,
    });
    expect(result.cardPayments[1]).to.include({ date: `${NEXT_MONTH}-25`, amount: 600 });
    expect(result.monthlyNetForecastByType.cash[THIS_MONTH]).to.equal(-2050);
    expect(result.monthlyNetForecastByType.cash[NEXT_MONTH]).to.equal(-1600);
    expect(result.monthlyNetForecastByType.credit[THIS_MONTH]).to.equal(450);
    expect(result.monthlyNetForecastByType.credit[NEXT_MONTH]).to.equal(0);
    expect(result.monthlyNetForecast[THIS_MONTH]).to.equal(-1600);
  });

  it("lets the household's own card payment plan item win, so nothing counts twice", async () => {
    await services.forecastService.createForecastItem({
      category: "Bills",
      amount: -900,
      frequency: "once",
      target_month: NEXT_MONTH,
      notes: "Credit Card Payment",
      account_type: "cash",
    });

    const result = await projection();

    expect(result.cardPayments.map((p) => p.month)).to.not.include(NEXT_MONTH);
    expect(result.cardPayments.map((p) => p.month)).to.include(THIS_MONTH);
    expect(result.monthlyNetForecastByType.cash[NEXT_MONTH]).to.equal(-1900);
  });

  it("keeps the payment when the household's plan item names another card, one without a payment day yet", async () => {
    if (ids.Amex === undefined) await addAccount("Amex", "credit");
    await services.forecastService.createForecastItem({
      category: "Bills",
      amount: -200,
      frequency: "once",
      target_month: NEXT_MONTH,
      notes: "Amex card payment",
      account_type: "cash",
    });

    const result = await projection();

    expect(result.cardPayments.map((p) => [p.cardName, p.month])).to.deep.include(["Visa", NEXT_MONTH]);
  });

  describe("a plan item saved for a card (#1908)", () => {
    const planned = (overrides) =>
      services.forecastService.createForecastItem({
        category: "Bills",
        amount: -900,
        frequency: "once",
        target_month: NEXT_MONTH,
        account_type: "cash",
        ...overrides,
      });

    it("stands in for that card's payment in its month, whatever its words", async () => {
      await planned({ notes: "Visa bill", card_account_id: ids.Visa });

      const result = await projection();

      expect(result.cardPayments.map((p) => p.month)).to.not.include(NEXT_MONTH);
      expect(result.plannedCardPayments).to.deep.include({ cardAccountId: ids.Visa, month: NEXT_MONTH, items: [{ id: result.plannedCardPayments[0].items[0].id, amount: 900 }] });
      expect(result.monthlyNetForecastByType.cash[NEXT_MONTH]).to.equal(-1900);
    });

    it("never stands in for another card's, though its words say card payment", async () => {
      if (ids.Amex === undefined) await addAccount("Amex", "credit");
      await planned({ notes: "Credit Card Payment", card_account_id: ids.Amex });

      const result = await projection();

      expect(result.cardPayments.map((p) => [p.cardName, p.month])).to.deep.include(["Visa", NEXT_MONTH]);
    });

    const edit = (item, overrides = {}) =>
      services.forecastService.updateForecastItem(item.id, { category: "Bills", amount: -950, frequency: "once", target_month: NEXT_MONTH, account_type: "cash", notes: "Visa bill", ...overrides });

    it("keeps its card when saved again without one", async () => {
      const item = await planned({ notes: "Visa bill", card_account_id: ids.Visa });

      expect((await edit(item)).card_account_id).to.equal(ids.Visa);
    });

    it("lets go of its card once it is no longer cash going out", async () => {
      const item = await planned({ notes: "Visa bill", card_account_id: ids.Visa });

      expect((await edit(item, { account_type: "credit" })).card_account_id).to.equal(null);
      expect((await edit(item, { card_account_id: ids.Visa, amount: 950 })).card_account_id).to.equal(null);
    });

    it("saves no card for an account that is not a card, so an edit never fails on one that changed", async () => {
      const item = await planned({ notes: "x", card_account_id: ids.Checking });

      expect(item.card_account_id).to.equal(null);
      expect((await edit(item, { card_account_id: 999999 })).card_account_id).to.equal(null);
    });

    it("saves no card for a loan, a credit account the projection never pays as a card (#2752)", async () => {
      if (ids.Mortgage === undefined) {
        await addAccount("Mortgage", "credit");
        await dbManager.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (?, ?)", [ids.Mortgage, 4]);
      }

      const item = await planned({ notes: "Mortgage", card_account_id: ids.Mortgage });

      expect(item).to.include({ card_account_id: null, card_chosen: 0 });
    });

    it("stands in for its card inside a what-if in the plan, and a duplicated what-if keeps the card", async () => {
      const scenarios = services.scenarioService;
      const whatIf = await scenarios.createScenario("Pay down", undefined, true, THIS_MONTH);
      await planned({ notes: "Pay off early", card_account_id: ids.Visa, scenario_id: whatIf.id });

      const result = await projection();
      const copy = await scenarios.duplicateScenario(whatIf.id);
      const copied = (await scenarios.getScenarioWithItems(copy.id)).items;

      expect(result.cardPayments.map((p) => p.month)).to.not.include(NEXT_MONTH);
      expect(copied.map((item) => item.card_account_id)).to.deep.equal([ids.Visa]);
      await scenarios.deleteScenario(copy.id);
      await scenarios.deleteScenario(whatIf.id);
    });

    it("comes back on Undo without its card when the card was deleted meanwhile", async () => {
      await addAccount("Gone Card", "credit");
      const item = await planned({ notes: "Gone bill", card_account_id: ids["Gone Card"] });
      const planItems = ServiceContainer.forDatabase(dbManager).get("planItemsPageService");

      await planItems.removePlanItem(item.id);
      await dbManager.runAsync("DELETE FROM accounts WHERE id = ?", [ids["Gone Card"]]);
      await planItems.restorePlanItem(item.id);

      expect((await services.forecastService.getForecastItem(item.id)).card_account_id).to.equal(null);
    });

    it("comes back on Undo without its card when a new card took the deleted one's id", async () => {
      await addAccount("Old Card", "credit");
      const item = await planned({ notes: "Old bill", card_account_id: ids["Old Card"] });
      const planItems = ServiceContainer.forDatabase(dbManager).get("planItemsPageService");

      await planItems.removePlanItem(item.id);
      await dbManager.runAsync("DELETE FROM accounts WHERE id = ?", [ids["Old Card"]]);
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type, created_at) VALUES (?, 'New Card', 'credit', datetime('now', '+1 minute'))", [ids["Old Card"]]);
      await planItems.restorePlanItem(item.id);

      expect((await services.forecastService.getForecastItem(item.id)).card_account_id).to.equal(null);
    });

    it("keeps its card on the copies a one-month category change and a change of amount make", async () => {
      const item = await planned({ frequency: "monthly", target_month: LAST_MONTH, notes: "Visa bill", card_account_id: ids.Visa });

      const copy = await services.forecastService.changeForecastCategory(item.id, "Debt", "occurrence", NEXT_MONTH);
      const { historyId } = await services.forecastService.changeAmountFrom(item.id, NEXT_MONTH, -950);

      expect(copy.card_account_id).to.equal(ids.Visa);
      expect((await services.forecastService.getForecastItem(historyId)).card_account_id).to.equal(ids.Visa);
    });

    it("lets go of its card when saved with none, though its words still name the card (#2731)", async () => {
      const item = await planned({ notes: "Credit Card Payment, Visa", card_account_id: ids.Visa });

      await edit(item, { notes: "Credit Card Payment, Visa", card_account_id: null });
      const result = await projection();

      expect(result.cardPayments.map((p) => [p.cardName, p.month])).to.deep.include(["Visa", NEXT_MONTH]);
    });

    it("keeps none as chosen on the copies a change of amount makes (#2731)", async () => {
      const item = await planned({ frequency: "monthly", target_month: LAST_MONTH, notes: "Credit Card Payment, Visa", card_account_id: ids.Visa });
      await edit(item, { frequency: "monthly", target_month: LAST_MONTH, notes: "Credit Card Payment, Visa", card_account_id: null });

      const { historyId } = await services.forecastService.changeAmountFrom(item.id, NEXT_MONTH, -950);
      const history = await services.forecastService.getForecastItem(historyId);

      expect([history.card_account_id, history.card_chosen]).to.deep.equal([null, 1]);
    });
  });

  it("still reads an item by its words after a save as a credit line and back, with no card sent (#2731)", async () => {
    const input = { category: "Bills", amount: -900, frequency: "once", target_month: NEXT_MONTH, notes: "Credit Card Payment", account_type: "cash" };
    const item = await services.forecastService.createForecastItem({ ...input, account_type: "credit" });
    await services.forecastService.updateForecastItem(item.id, { ...input, account_type: "credit" });
    await services.forecastService.updateForecastItem(item.id, input);

    const result = await projection();

    expect(result.cardPayments.map((p) => p.month)).to.not.include(NEXT_MONTH);
  });

  it("records no choice for a card it can't keep: not cash going out, or not a card (#2731)", async () => {
    const input = { category: "Bills", amount: -900, frequency: "once", target_month: NEXT_MONTH, notes: "Credit Card Payment", account_type: "cash" };
    const credit = await services.forecastService.createForecastItem({ ...input, account_type: "credit", card_account_id: ids.Visa });
    const cash = await services.forecastService.createForecastItem(input);
    await services.forecastService.updateForecastItem(cash.id, { ...input, card_account_id: ids.Checking });
    await services.forecastService.updateForecastItem(cash.id, { ...input, amount: 50, card_account_id: null });

    expect(credit.card_chosen).to.equal(0);
    expect((await services.forecastService.getForecastItem(cash.id)).card_chosen).to.equal(0);
  });

  it("goes back to its words when a save drops its card for not paying one (#2731)", async () => {
    const input = { category: "Bills", amount: -900, frequency: "once", target_month: NEXT_MONTH, notes: "Credit Card Payment", account_type: "cash" };
    const item = await services.forecastService.createForecastItem({ ...input, card_account_id: ids.Visa });
    await services.forecastService.updateForecastItem(item.id, { ...input, amount: 150 });
    await services.forecastService.updateForecastItem(item.id, input);

    const result = await projection();

    expect((await services.forecastService.getForecastItem(item.id)).card_chosen).to.equal(0);
    expect(result.cardPayments.map((p) => p.month)).to.not.include(NEXT_MONTH);
  });

  describe("the plan form's Pays card choices (#2731)", () => {
    before(async () => {
      if (ids.Amex === undefined) await addAccount("Amex", "credit");
      if (ids.Closed === undefined) await addAccount("Closed", "credit");
      if (ids["Car loan"] === undefined) await addAccount("Car loan", "credit");
      await dbManager.runAsync("UPDATE accounts SET closed_on = ? WHERE id = ?", [LAST_MONTH + "-01", ids.Closed]);
      await dbManager.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (?, 6.25)", [ids["Car loan"]]);
    });

    const plannedItem = (overrides) =>
      services.forecastService.createForecastItem({ category: "Bills", amount: -900, frequency: "once", target_month: NEXT_MONTH, account_type: "cash", ...overrides });
    const cardChoices = async (id, draft = {}) =>
      ServiceContainer.forDatabase(dbManager).get("cardPaymentPatternService").cardChoices(id === undefined ? null : await services.forecastService.getForecastItem(id), draft);
    const choiceNames = (choices) => choices.cards.map((c) => c.name);

    it("lists the household's open cards, not its cash accounts, closed cards or loans", async () => {
      const choices = await cardChoices();

      expect(choiceNames(choices)).to.include.members(["Visa", "Amex"]);
      expect(choiceNames(choices)).to.not.include.members(["Checking", "Car loan"]);
      expect(choiceNames(choices).some((name) => name.startsWith("Closed"))).to.equal(false);
      expect(choices).to.include({ pays: null, paysEveryCard: false });
    });

    it("says which card an item pays: its saved card, the one its words name, or every card when they name none", async () => {
      const saved = await plannedItem({ notes: "Visa bill", card_account_id: ids.Visa });
      const worded = await plannedItem({ notes: "Credit Card Payment, Amex" });
      const every = await plannedItem({ notes: "Credit Card Payment" });

      expect(await cardChoices(saved.id)).to.include({ pays: ids.Visa, paysEveryCard: false });
      expect(await cardChoices(worded.id)).to.include({ pays: ids.Amex, paysEveryCard: false });
      expect(await cardChoices(every.id)).to.include({ pays: null, paysEveryCard: true });
    });

    it("reads the form as it stands: a new item's words, or an older item reworded or turned into cash going out", async () => {
      const credit = await plannedItem({ notes: "Credit Card Payment, Amex", account_type: "credit" });

      expect(await cardChoices(undefined, { category: "Bills", notes: "Credit Card Payment, Amex", account_type: "cash", amount: -900 })).to.include({ pays: ids.Amex });
      expect(await cardChoices(credit.id)).to.include({ pays: null });
      expect(await cardChoices(credit.id, { account_type: "cash" })).to.include({ pays: ids.Amex });
      expect(await cardChoices(credit.id, { account_type: "cash", notes: "Monthly bills" })).to.include({ pays: null, paysEveryCard: false });
    });

    it("says an item saved with none pays none, though its words name a card", async () => {
      const item = await plannedItem({ notes: "Credit Card Payment, Visa", card_account_id: null });

      expect(await cardChoices(item.id)).to.include({ pays: null, paysEveryCard: false });
    });

    it("keeps a closed card in the list for the item that pays it", async () => {
      const item = await plannedItem({ notes: "Last bill", card_account_id: ids.Closed });

      const choices = await cardChoices(item.id);

      expect(choices.pays).to.equal(ids.Closed);
      expect(choices.cards).to.deep.include({ id: ids.Closed, name: "Closed (closed)" });
    });
  });

  it("keeps the payment when a later month is asked for, and shows only that month's", async () => {
    const later = await services.forecastService.getForecastProjection(1, NEXT_MONTH);

    expect(later.cardPayments.map((p) => [p.date, p.amount])).to.deep.equal([[`${NEXT_MONTH}-25`, 600]]);
    expect(later.monthlyNetForecastByType.cash[NEXT_MONTH]).to.equal(-1600);
  });

  it("takes the payments of the months before a later focus month off the cash it opens with (#1803)", async () => {
    const focus = addMonths(THIS_MONTH, 3);

    const later = await services.forecastService.getForecastProjection(1, focus);

    expect(later.leadNetByType.cash).to.equal(3 * -1000 - (1050 + 600 + 600));
    expect(later.leadNetByType.credit).to.equal(3 * -600 + (1050 + 600 + 600));
  });

  describe("a later focus month opens once lower by each payment before it", () => {
    const FOCUS = addMonths(THIS_MONTH, 3);
    const paymentsBefore = 1050 + 600 + 600;
    const todayCash = async () => (await services.accountService.getBalanceTotalsByType()).cash;

    it("on the Months dashboard (#1803)", async () => {
      const summary = await ServiceContainer.forDatabase(dbManager)
        .get("monthlySummaryService")
        .getUnifiedMonthlySummary({ priorMonthCount: 0, futureMonthCount: 0, focusMonth: FOCUS });
      const opening = summary.columns.find((c) => c.month === FOCUS && c.type === "opening");

      expect(summary.accountBalances.get("cash").get(opening.key)).to.equal((await todayCash()) - 3 * 1000 - paymentsBefore);
    });

    it("on Days' projected starting cash (#679)", async () => {
      const { projectedStart } = await ServiceContainer.forDatabase(dbManager).get("daysPageService").getCashStatus(FOCUS);

      expect(projectedStart.restOfThisMonthNet).to.equal(-1000 - 1050);
      expect(projectedStart.betweenNet).to.equal(2 * -1000 - (600 + 600));
      expect(projectedStart.startingCash).to.equal((await todayCash()) - 3 * 1000 - paymentsBefore);
    });
  });

  it("lists for Days the same payment Months › Cash takes, an active what-if's card spending included", async () => {
    const scenario = await services.scenarioService.createScenario(`Card what-if ${Date.now()}`, "", true, NEXT_MONTH, null);
    await services.forecastService.createForecastItem({
      category: "New sofa",
      amount: -400,
      frequency: "monthly",
      target_month: NEXT_MONTH,
      scenario_id: scenario.id,
      account_type: "credit",
    });
    try {
      const listed = await services.forecastService.getProjectedCardPayments(NEXT_MONTH);
      const projected = (await projection()).cardPayments.filter((p) => p.month === NEXT_MONTH);

      expect(listed.map((p) => p.amount)).to.deep.equal([1000]);
      expect(listed).to.deep.equal(projected);
    } finally {
      await dbManager.runAsync("UPDATE scenarios SET is_active = 0");
    }
  });

  it("names each card's next payment for the Credit view, the first one the projection takes (#1866)", async () => {
    const [first] = (await projection()).cardPayments;

    expect(await services.forecastService.getNextCardPayments()).to.deep.equal([first]);
  });

  it("projects no card payment past the projection's reach", async () => {
    const tooFar = addMonths(THIS_MONTH, 61);

    expect(await services.forecastService.getProjectedCardPayments(tooFar)).to.deep.equal([]);
  });

  describe("on Days' Cash Status", () => {
    const cashStatus = (month) => ServiceContainer.forDatabase(dbManager).get("daysPageService").getCashStatus(month);

    it("counts this month's card payment as a forecast expense still to come and lists it", async () => {
      const status = await cashStatus(THIS_MONTH);

      expect(status.cardPayments.map((p) => [p.cardName, p.date, p.amount])).to.deep.equal([["Visa", `${THIS_MONTH}-25`, 1050]]);
      expect(status.cashForecastData.expenseTotal).to.equal(-2050);
      expect(status.cashForecastData.projectionExpenseTotal).to.equal(-2050);
      expect(status.cashForecastData.expenseItemCount).to.equal(2);
    });

    it("counts next month's in its month plan, and this month's in the cash it starts with", async () => {
      const status = await cashStatus(NEXT_MONTH);

      expect(status.cardPayments.map((p) => [p.date, p.amount])).to.deep.equal([[`${NEXT_MONTH}-25`, 600]]);
      expect(status.cashForecastData.expenseTotal).to.equal(-1600);
      expect(status.projectedStart.restOfThisMonthNet).to.equal(-2050);
    });

    it("lists nothing for a past month", async () => {
      const status = await cashStatus(LAST_MONTH);

      expect(status.cardPayments).to.deep.equal([]);
    });
  });

  describe("a card without enough payment history", () => {
    let other;
    let otherPath;
    let otherForecasts;

    before(async () => {
      otherPath = getTestDatabasePath("forecast-card-payments-insufficient");
      other = DatabaseManager.getTestInstance(otherPath);
      await other.waitUntilReady();
      otherForecasts = createTestServices(other).forecastService;
      await other.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash'), ('Store Card', 'credit')");
      const insert = "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE name = ?), 'x', ?, 'Shopping')";
      for (const month of [addMonths(THIS_MONTH, -2), LAST_MONTH]) {
        await other.runAsync(insert, [`${month}-10`, "Store Card", 300]);
      }
      await other.runAsync(insert, [`${THIS_MONTH}-01`, "Store Card", -250]);
      await otherForecasts.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", account_type: "cash" });
      await otherForecasts.createForecastItem({ category: "Shopping", amount: -600, frequency: "monthly", account_type: "credit" });
    });

    after(async () => {
      await other.close();
      try {
        fs.unlinkSync(otherPath);
      } catch {
        // Windows may still hold the file.
      }
    });

    it("leaves the projection exactly as it was", async () => {
      const result = await otherForecasts.getForecastProjection(3, THIS_MONTH);

      expect(result.cardPayments).to.deep.equal([]);
      expect(result.monthlyNetForecastByType.cash[THIS_MONTH]).to.equal(-1000);
      expect(result.monthlyNetForecastByType.credit[THIS_MONTH]).to.equal(-600);
    });
  });
  describe("a card whose payment habit is not a day of the month (#1877)", () => {
    let other;
    let otherPath;
    let otherForecasts;
    const daysBefore = (date, days) => {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - days);
      return d.toISOString().slice(0, 10);
    };

    before(async () => {
      otherPath = getTestDatabasePath("forecast-card-payments-habits");
      other = DatabaseManager.getTestInstance(otherPath);
      await other.waitUntilReady();
      otherForecasts = createTestServices(other).forecastService;
      await other.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash'), ('Biweekly Card', 'credit'), ('Scatter Card', 'credit')");
      const idOf = async (name) => Number((await other.allAsync("SELECT id FROM accounts WHERE name = ?", [name]))[0].id);
      const [checking, biweekly, scatter] = [await idOf("Checking"), await idOf("Biweekly Card"), await idOf("Scatter Card")];
      const insert = "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'x', ?, 'Shopping')";
      const pay = async (card, date) => {
        await other.runAsync(insert, [date, checking, -300]);
        await other.runAsync(insert, [date, card, 300]);
        await other.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [checking, card]);
        await other.runAsync("UPDATE transactions SET transfer_id = (SELECT MAX(id) FROM transfers) WHERE date = ? AND account_id IN (?, ?) AND transfer_id IS NULL", [date, checking, card]);
      };
      for (let back = 8; back >= 0; back--) await pay(biweekly, daysBefore(getCurrentDate(), 3 + back * 14));
      for (let back = 4; back >= 1; back--) {
        for (const day of ["03", "14", "28"]) await pay(scatter, `${addMonths(THIS_MONTH, -back)}-${day}`);
      }
      await otherForecasts.createForecastItem({ category: "Shopping", amount: -600, frequency: "monthly", account_type: "credit" });
    });

    after(async () => {
      await other.close();
      try {
        fs.unlinkSync(otherPath);
      } catch {
        // Windows may still hold the file.
      }
    });

    it("lands both of next month's payments for a card paid every 14 days, and none for a card with no steady day", async () => {
      const result = await otherForecasts.getForecastProjection(3, THIS_MONTH);
      const nextMonths = result.cardPayments.filter((p) => p.month === NEXT_MONTH);

      expect(nextMonths.length).to.be.at.least(2);
      expect(nextMonths.every((p) => p.cardName === "Biweekly Card" && p.sourceAccountName === "Checking")).to.equal(true);
      expect(result.cardPayments.map((p) => p.cardName)).not.to.include("Scatter Card");
    });
  });

  describe("a card paid from an investment account", () => {
    let other;
    let otherPath;
    let otherForecasts;

    before(async () => {
      otherPath = getTestDatabasePath("forecast-card-payments-investment-source");
      other = DatabaseManager.getTestInstance(otherPath);
      await other.waitUntilReady();
      otherForecasts = createTestServices(other).forecastService;
      await other.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash'), ('Brokerage', 'investment'), ('Sweep Card', 'credit')");
      const idOf = async (name) => Number((await other.allAsync("SELECT id FROM accounts WHERE name = ?", [name]))[0].id);
      const [brokerage, card] = [await idOf("Brokerage"), await idOf("Sweep Card")];
      const insert = "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'x', ?, 'Shopping')";
      for (let back = 3; back >= 1; back--) {
        const date = `${addMonths(THIS_MONTH, -back)}-25`;
        await other.runAsync(insert, [date, brokerage, -300]);
        await other.runAsync(insert, [date, card, 300]);
        await other.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [brokerage, card]);
        await other.runAsync(
          "UPDATE transactions SET transfer_id = (SELECT MAX(id) FROM transfers) WHERE date = ? AND account_id IN (?, ?)",
          [date, brokerage, card],
        );
      }
      await other.runAsync(insert, [`${THIS_MONTH}-01`, card, -250]);
      await otherForecasts.createForecastItem({ category: "Shopping", amount: -600, frequency: "monthly", account_type: "credit" });
    });

    after(async () => {
      await other.close();
      try {
        fs.unlinkSync(otherPath);
      } catch {
        // Windows may still hold the file.
      }
    });

    it("takes nothing from cash: the money never leaves a cash account", async () => {
      const result = await otherForecasts.getForecastProjection(3, THIS_MONTH);

      expect(result.cardPayments).to.deep.equal([]);
      expect(result.monthlyNetForecastByType.credit[THIS_MONTH]).to.equal(-600);
    });
  });
});
