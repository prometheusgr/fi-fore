const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const VALID = { category: "Rent", amount: -900, frequency: "monthly", target_month: "2026-03" };

const RULES = [
  {
    rule: "one-time items need a start month",
    input: { ...VALID, frequency: "once", target_month: undefined },
    message: "target_month is required for one-time forecast items",
  },
  {
    rule: "yearly items need a start month",
    input: { ...VALID, frequency: "yearly", target_month: undefined },
    message: "target_month is required for yearly forecast items to specify which month they occur",
  },
  {
    rule: "forecast_type is transaction or category",
    input: { ...VALID, forecast_type: "budget" },
    message: "Invalid forecast_type. Must be 'transaction' or 'category'",
  },
  {
    rule: "account_type is a known account type",
    input: { ...VALID, account_type: "savings" },
    message: "Invalid account_type. Must be 'cash', 'credit', or 'investment'",
  },
  {
    rule: "end month is on or after the start month",
    input: { ...VALID, end_month: "2026-02" },
    message: "End month must be on or after the start month",
  },
  {
    rule: "one category forecast per category per month",
    input: { ...VALID, category: "Groceries", forecast_type: "category" },
    message:
      "A category forecast already exists for Groceries in 2026-03. Only one category forecast per category per month is allowed.",
  },
];

async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return { name: error.name, message: error.message };
  }
  return null;
}

describe("ForecastService create and update validate alike (#1717)", () => {
  let dbManager;
  let service;
  let editedId;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-validation-parity"));
    service = createTestServices(dbManager).forecastService;
    await dbManager.waitUntilReady();
    await service.createForecastItem({ ...VALID, category: "Groceries", forecast_type: "category" });
    editedId = (await service.createForecastItem({ ...VALID, notes: "edited" })).id;
  });

  after(async () => {
    await dbManager.close();
  });

  for (const { rule, input, message } of RULES) {
    it(`${rule}: rejected the same way on create and update`, async () => {
      const onCreate = await rejection(service.createForecastItem(input));
      const onUpdate = await rejection(service.updateForecastItem(editedId, input));
      expect(onCreate).to.deep.equal({ name: "ValidationError", message });
      expect(onUpdate).to.deep.equal(onCreate);
    });
  }

  it("update may keep its own category forecast's month", async () => {
    const own = await service.createForecastItem({ ...VALID, category: "Fuel", forecast_type: "category" });
    const updated = await service.updateForecastItem(own.id, { ...VALID, category: "Fuel", forecast_type: "category", amount: -120 });
    expect(updated.amount).to.equal(-120);
  });
});
