const { expect } = require("chai");
const {
  TypicalUnplannedService,
  TYPICAL_UNPLANNED_WINDOW_MONTHS,
  TYPICAL_UNPLANNED_MIN_MONTHS,
} = require("../dist/services/TypicalUnplannedService");

function txn(id, amount, category, extra = {}) {
  return { transaction_id: id, amount, category, is_matched: false, history: false, ...extra };
}

function reconciliationsBy(monthly, suggestionsBy = {}) {
  const asked = [];
  const service = {
    async getMonthlyReconciliation(month, accountTypes) {
      asked.push({ month, accountTypes });
      return { month, transactions: monthly[month] ?? [], transfer_suggestions: suggestionsBy[month] ?? [] };
    },
  };
  return { service, asked };
}

function plannedCategories(categories = []) {
  return { getPlannedCategories: async () => categories };
}

function typicalFor(monthly, categories, suggestionsBy) {
  const { service } = reconciliationsBy(monthly, suggestionsBy);
  return new TypicalUnplannedService(service, plannedCategories(categories)).getTypicalUnplanned("2026-11", ["cash"]);
}

describe("TypicalUnplannedService (#1483, #1781)", () => {
  it("looks back a year of whole months before the current one", async () => {
    const { service, asked } = reconciliationsBy({});
    await new TypicalUnplannedService(service, plannedCategories()).getTypicalUnplanned("2026-11", ["cash"]);
    expect(TYPICAL_UNPLANNED_WINDOW_MONTHS).to.equal(12);
    expect(asked.map((a) => a.month)).to.deep.equal([
      "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04",
      "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10",
    ]);
    expect(asked.every((a) => a.accountTypes[0] === "cash")).to.equal(true);
  });

  it("asks for the window's months together, not one after another (#1838)", async () => {
    let inFlight = 0;
    let peak = 0;
    const service = {
      async getMonthlyReconciliation(month) {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight -= 1;
        return { month, transactions: [], transfer_suggestions: [] };
      },
    };
    await new TypicalUnplannedService(service, plannedCategories()).getTypicalUnplanned("2026-11", ["cash"]);
    expect(peak).to.equal(TYPICAL_UNPLANNED_WINDOW_MONTHS);
  });

  it("averages unforecasted category spending over the months of history, one-offs included", async () => {
    const typical = await typicalFor({
      "2026-07": [txn(1, -100, "Dining")],
      "2026-08": [txn(2, -100, "Dining"), txn(3, -800, "Renovation")],
      "2026-09": [txn(4, -100, "Dining")],
      "2026-10": [txn(5, -100, "Dining")],
    });
    expect(typical.monthly).to.equal(-300);
    expect(typical.monthsOfHistory).to.equal(4);
  });

  it("leaves out spending in a category the plan forecasts", async () => {
    const typical = await typicalFor(
      {
        "2026-08": [txn(1, -500, "Groceries"), txn(2, -30, "Dining")],
        "2026-09": [txn(3, -500, "Groceries"), txn(4, -30, "Dining")],
        "2026-10": [txn(5, -500, "Groceries"), txn(6, -30, "Dining")],
      },
      ["Groceries"],
    );
    expect(typical.monthly).to.equal(-30);
  });

  it("asks the plan for categories live from this month on, for the view's account types", async () => {
    const asked = [];
    const planned = { getPlannedCategories: async (...args) => (asked.push(args), []) };
    await new TypicalUnplannedService(reconciliationsBy({}).service, planned).getTypicalUnplanned("2026-11", ["cash"]);
    expect(asked).to.deep.equal([["2026-11", ["cash"]]]);
  });

  it("never adds income, and lets a refund offset its own category", async () => {
    const typical = await typicalFor({
      "2026-08": [txn(1, 9000, "Bonus"), txn(2, -100, "Dining")],
      "2026-09": [txn(3, 30, "Dining"), txn(4, -60, "Dining")],
      "2026-10": [txn(5, -50, "Dining")],
    });
    expect(typical.monthly).to.equal(-60);
  });

  it("leaves out uncategorized rows", async () => {
    const typical = await typicalFor({
      "2026-08": [txn(1, -10000, "Uncategorized"), txn(2, -30, "Dining")],
      "2026-09": [txn(3, -700, ""), txn(4, -30, "Dining")],
      "2026-10": [txn(5, -30, "Dining")],
    });
    expect(typical.monthly).to.equal(-30);
  });

  it("leaves out matched spending, history rows and suggested transfer legs", async () => {
    const typical = await typicalFor(
      {
        "2026-08": [txn(1, -40, "Dining"), txn(2, -500, "Dining", { is_matched: true })],
        "2026-09": [txn(3, -40, "Dining"), txn(4, -900, "Dining", { history: true })],
        "2026-10": [txn(5, -40, "Dining"), txn(6, -700, "Dining")],
      },
      [],
      { "2026-10": [{ out: { transaction_id: 6 }, into: { transaction_id: 99 } }] },
    );
    expect(typical.monthly).to.equal(-40);
  });

  it("has no typical figure under three months of history", async () => {
    const typical = await typicalFor({
      "2026-09": [txn(1, -30, "Dining")],
      "2026-10": [txn(2, -60, "Dining"), txn(3, -5, "Dining", { history: true })],
      "2026-06": [txn(4, -10, "Dining", { history: true })],
    });
    expect(TYPICAL_UNPLANNED_MIN_MONTHS).to.equal(3);
    expect(typical.monthsOfHistory).to.equal(2);
    expect(typical.monthly).to.equal(null);
  });

  it("names the window and the rows the figure is built from", async () => {
    const { service } = reconciliationsBy({
      "2026-08": [txn(1, -30, "Dining"), txn(2, -500, "Groceries"), txn(3, 9000, "Bonus")],
      "2026-09": [txn(4, -10, "Dining", { is_matched: true }), txn(5, -700, "Uncategorized")],
      "2026-10": [txn(6, -60, "Renovation")],
    });
    const typed = new TypicalUnplannedService(service, plannedCategories(["Groceries"]));
    const typical = await typed.getTypicalUnplanned("2026-11", ["cash"]);
    expect(typical.fromDate).to.equal("2025-11-01");
    expect(typical.toDate).to.equal("2026-10-31");
    expect(await typed.getUnplannedTransactionIds("2026-11", ["cash"])).to.deep.equal([1, 6]);
  });
});
