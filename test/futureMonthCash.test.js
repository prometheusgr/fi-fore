const { expect } = require("chai");
const { pinTimezone } = require("./helpers/pinTimezone");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
const { remainingPlanNet } = require("../dist/utils/accountBalances");
const { projectStartingCash } = require("../dist/services/futureMonthCash");

describe("remainingPlanNet (#679)", () => {
  it("adds open plan items and each budget's unspent remainder, signed", () => {
    expect(
      remainingPlanNet({
        unmatched_forecasts: [{ forecasted_amount: 1000 }, { forecasted_amount: -200 }],
        category_forecast_aggregations: [
          { forecast: { category: "Dining" }, forecastAmount: -500, actualTotal: -200 },
          { forecast: { category: "Fuel" }, forecastAmount: -100, actualTotal: -300 },
          { forecast: { category: "Side job" }, forecastAmount: 400, actualTotal: 100 },
        ],
      }),
    ).to.equal(1000 - 200 - 300 + 0 + 300);
  });

  it("is zero for a month with nothing left to come", () => {
    expect(remainingPlanNet({ unmatched_forecasts: [], category_forecast_aggregations: undefined })).to.equal(0);
  });
});

describe("remainingPlanNet paid but unmatched items (#1377)", () => {
  const plan = (category, forecasted_amount) => ({ category, forecasted_amount });
  const paid = (category, amount) => ({ category, amount });
  const net = (forecasts, transactions, aggregations) =>
    remainingPlanNet({
      unmatched_forecasts: forecasts,
      unmatched_transactions: transactions,
      category_forecast_aggregations: aggregations,
    });

  it("does not take a paid but unmatched Rent off today's cash a second time", () => {
    expect(net([plan("Rent", -1800)], [paid("Rent", -1800)])).to.equal(0);
  });

  it("keeps only what is left of a partly paid plan item", () => {
    expect(net([plan("Rent", -1800)], [paid("Rent", -1000)])).to.equal(-800);
  });

  it("never turns an over-paid plan item into money coming in", () => {
    expect(net([plan("Rent", -1800)], [paid("Rent", -2000)])).to.equal(0);
  });

  it("does not add unmatched planned income a second time", () => {
    expect(net([plan("Pay", 4000), plan("Rent", -1800)], [paid("Pay", 4000)])).to.equal(-1800);
  });

  it("ignores a refund, which has the opposite sign", () => {
    expect(net([plan("Rent", -1800)], [paid("Rent", 300)])).to.equal(-1800);
  });

  it("uses a split payment once across the category's plan items", () => {
    const result = net([plan("Rent", -1000), plan("Rent", -1000)], [paid("Rent", -600), paid("Rent", -650.1)]);
    expect(result).to.equal(-749.9);
  });

  it("leaves a category with its own budget to the budget's netting", () => {
    const budget = { forecast: { category: "Rent" }, forecastAmount: -500, actualTotal: -100 };
    expect(net([plan("Rent", -1800)], [paid("Rent", -1800)], [budget])).to.equal(-1800 - 400);
  });
});

describe("remainingPlanNet pairs across the category tree and skips transfer legs (#1389)", () => {
  const plan = (category, category_path, forecasted_amount) => ({ category, category_path, forecasted_amount });
  const paid = (transaction_id, category, category_path, amount) => ({ transaction_id, category, category_path, amount });
  const net = (forecasts, transactions, transfer_suggestions = []) =>
    remainingPlanNet({ unmatched_forecasts: forecasts, unmatched_transactions: transactions, transfer_suggestions });

  it("lets a charge in a subcategory pay the plan item on its parent", () => {
    expect(net([plan("Housing", "Housing", -1800)], [paid(1, "Rent", "Housing > Rent", -1800)])).to.equal(0);
  });

  it("does not let a charge on the parent pay a plan item in its subcategory, which it may have nothing to do with", () => {
    expect(net([plan("Rent", "Housing > Rent", -1800)], [paid(1, "Housing", "Housing", -1800)])).to.equal(-1800);
  });

  it("does not let a sibling subcategory pay the plan item", () => {
    expect(net([plan("Rent", "Housing > Rent", -1800)], [paid(1, "Utilities", "Housing > Utilities", -1800)])).to.equal(-1800);
  });

  it("pays the item from its own category before a related one", () => {
    const forecasts = [plan("Housing", "Housing", -500), plan("Rent", "Housing > Rent", -1800)];
    const transactions = [paid(1, "Housing", "Housing", -500), paid(2, "Rent", "Housing > Rent", -1800)];
    expect(net(forecasts, transactions)).to.equal(0);
  });

  it("never lets a suggested transfer leg pay a plan item", () => {
    const transfer = { out: { transaction_id: 1 }, into: { transaction_id: 2 } };
    expect(net([plan("Rent", "Rent", -1800)], [paid(1, "Rent", "Rent", -1800)], [transfer])).to.equal(-1800);
  });
});

describe("remainingPlanNet reviewed charges (#1378)", () => {
  it("does not take a reviewed Rent charge off today's cash a second time", () => {
    expect(
      remainingPlanNet({
        unmatched_forecasts: [{ category: "Rent", forecasted_amount: -1800 }],
        unmatched_transactions: [],
        reviewed_transactions: [{ transaction_id: 9, category: "Rent", amount: -1800 }],
      }),
    ).to.equal(0);
  });
});

describe("projectStartingCash (#679)", () => {
  pinTimezone("America/Chicago");

  let dbManager;
  let services;
  const thisMonth = getCurrentMonth();

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("future-month-cash"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Card', 'credit')",
    );
    await dbManager.runAsync(
      "INSERT OR IGNORE INTO categories (name, parent_id) VALUES ('Pay', NULL), ('Rent', NULL), ('Bonus', NULL), ('Dining', NULL), ('Card spend', NULL)",
    );
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, target_month) VALUES
      ('Pay', 1000, 'monthly', 'cash', 'transaction', NULL),
      ('Rent', -2000, 'once', 'cash', 'transaction', '${thisMonth}'),
      ('Bonus', 300, 'once', 'cash', 'transaction', '${thisMonth}'),
      ('Dining', -500, 'monthly', 'cash', 'category', NULL),
      ('Card spend', -700, 'monthly', 'credit', 'transaction', NULL)
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
      (1, '${thisMonth}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -2000, 'Rent'),
      (2, '${thisMonth}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -200, 'Dining')
    `);
    const [rent] = await dbManager.allAsync("SELECT id FROM forecasts WHERE category = 'Rent'");
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, 1, 'manual')",
      [rent.id],
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const project = (month) => projectStartingCash(services, month, 5000);

  it("starts a month two out at today + the rest of this month + the month between", async () => {
    // Rest of this month: Pay 1000 + Bonus 300 + Dining's unspent -300; matched Rent is already in today's cash.
    // Month between: Pay 1000 + Dining -500. The credit plan never touches cash.
    expect(await project(addMonths(thisMonth, 2))).to.deep.equal({
      todayCash: 5000,
      thisMonth,
      restOfThisMonthNet: 1000,
      betweenFrom: addMonths(thisMonth, 1),
      betweenTo: addMonths(thisMonth, 1),
      betweenNet: 500,
      betweenMonths: [{ month: addMonths(thisMonth, 1), net: 500 }],
      startingCash: 6500,
    });
  });

  it("has no months between for next month", async () => {
    const start = await project(addMonths(thisMonth, 1));
    expect(start.betweenFrom).to.equal(null);
    expect(start.betweenNet).to.equal(0);
    expect(start.startingCash).to.equal(6000);
  });

  it("is null for this month and past months, which have their own starting balance", async () => {
    expect(await project(thisMonth)).to.equal(null);
    expect(await project(addMonths(thisMonth, -1))).to.equal(null);
  });
});

describe("projectStartingCash with a paid but unmatched plan item (#1377)", () => {
  pinTimezone("America/Chicago");

  let dbManager;
  let services;
  const thisMonth = getCurrentMonth();

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("future-month-cash-unmatched"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await dbManager.runAsync("INSERT OR IGNORE INTO categories (name, parent_id) VALUES ('Pay', NULL), ('Rent', NULL)");
    await dbManager.runAsync(`
      INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, target_month) VALUES
      ('Pay', 1000, 'monthly', 'cash', 'transaction', NULL),
      ('Rent', -1800, 'monthly', 'cash', 'transaction', NULL)
    `);
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (1, '${thisMonth}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1800, 'Rent')`,
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("projects next month's starting cash with the paid Rent counted once", async () => {
    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(thisMonth, ["cash"]);
    expect(reconciliation.unmatched_transactions.map((t) => t.category)).to.deep.equal(["Rent"]);
    expect(reconciliation.unmatched_forecasts.map((f) => f.category)).to.include("Rent");

    // Today's 5000 already holds the -1800 Rent; only Pay 1000 is still to come.
    const start = await projectStartingCash(services, addMonths(thisMonth, 1), 5000);
    expect(start.restOfThisMonthNet).to.equal(1000);
    expect(start.startingCash).to.equal(6000);
  });
});

describe("remainingPlanNet skips a payment from another payee (#1801)", () => {
  const plan = (forecasted_amount, notes) => ({ category: "Other Income", forecasted_amount, notes });
  const paid = (amount, description) => ({ category: "Other Income", amount, description });
  const net = (forecasts, reviewed) =>
    remainingPlanNet({ unmatched_forecasts: forecasts, unmatched_transactions: [], reviewed_transactions: reviewed });
  const insurance = "NORTHWIND INSURAN DES:NWD INS ID:0000000000 CO ID:XXXXX00000 PPD";

  it("keeps an open income item whole when the same-category deposits come from other payers", () => {
    expect(net([plan(12000.92, insurance)], [paid(7500.49, "FABRIKAMBK"), paid(42, "Zelle payment from")])).to.equal(12000.92);
  });

  it("still lets the item's own payee pay it when the amount differed and it went unmatched", () => {
    expect(net([plan(12000.92, insurance)], [paid(11830, "NORTHWIND INSURAN DES:NWD INS ID:0000000000")])).to.equal(170.92);
  });

  it("still lets any same-category payment pay an item with no payee", () => {
    expect(net([plan(12000.92, undefined)], [paid(7500.49, "FABRIKAMBK")])).to.equal(4500.43);
  });
});
