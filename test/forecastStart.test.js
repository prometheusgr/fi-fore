const { expect } = require("chai");
const {
  findForecastStart,
  START_MATCH_MIN_CONFIDENCE,
} = require("../dist/services/forecastStart");

const netflix = {
  category: "Streaming",
  amount: -15.99,
  frequency: "monthly",
  notes: "Netflix",
  account_type: "cash",
};

let nextId = 1;
function txn(date, overrides = {}) {
  return {
    id: nextId++,
    date,
    description: "NETFLIX.COM",
    amount: -15.99,
    category: "Streaming",
    account_type: "Cash",
    ...overrides,
  };
}

const months = (suggestion) =>
  suggestion.evidence.map((t) => t.date.slice(0, 7));

describe("findForecastStart (#533)", () => {
  it("walks monthly history back to the oldest month in an unbroken run", () => {
    const history = [
      txn("2026-03-04"),
      txn("2026-02-04"),
      txn("2026-01-05"),
      txn("2025-12-04"),
    ];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2025-12");
    expect(months(result)).to.deep.equal([
      "2026-03",
      "2026-02",
      "2026-01",
      "2025-12",
    ]);
  });

  it("stops the walk at a gap in the cadence", () => {
    const history = [
      txn("2026-03-04"),
      txn("2026-02-04"),
      txn("2025-12-04"),
      txn("2025-11-04"),
    ];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2026-02");
    expect(months(result)).to.deep.equal(["2026-03", "2026-02"]);
  });

  it("starts from last month when this month's charge has not landed yet", () => {
    const history = [txn("2026-02-20"), txn("2026-01-20")];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2026-01");
  });

  it("walks annual history in twelve-month steps", () => {
    const record = {
      ...netflix,
      amount: -139,
      frequency: "yearly",
      notes: "Amazon Prime",
    };
    const prime = (date) =>
      txn(date, { description: "Amazon Prime Membership", amount: -139 });
    const history = [prime("2026-03-10"), prime("2025-03-09"), prime("2024-03-11")];
    const result = findForecastStart(record, history, {
      anchorMonth: "2026-05",
    });
    expect(result.startMonth).to.equal("2024-03");
    expect(months(result)).to.deep.equal(["2026-03", "2025-03", "2024-03"]);
  });

  it("falls back to the anchor month when nothing matches", () => {
    const history = [
      txn("2026-02-04", { description: "Grocery Mart", amount: -82.4, category: "Food" }),
    ];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2026-03");
    expect(result.evidence).to.deep.equal([]);
  });

  it("ignores a run that stopped before last month", () => {
    const history = [txn("2025-12-04"), txn("2025-11-04")];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2026-03");
    expect(result.evidence).to.deep.equal([]);
  });

  it("ignores months after the anchor", () => {
    const history = [txn("2026-04-04"), txn("2026-03-04"), txn("2026-02-04")];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(months(result)).to.deep.equal(["2026-03", "2026-02"]);
  });

  it("does not count transactions below the match threshold", () => {
    const history = [
      txn("2026-03-04"),
      txn("2026-02-04", {
        description: "Corner Cafe",
        amount: -4.5,
        category: "Dining",
      }),
    ];
    const result = findForecastStart(netflix, history, {
      anchorMonth: "2026-03",
    });
    expect(result.startMonth).to.equal("2026-03");
    expect(START_MATCH_MIN_CONFIDENCE).to.be.a("number");
  });

  it("keeps the best match per month as evidence", () => {
    const weaker = txn("2026-03-01", { description: "Netflix gift", amount: -14 });
    const best = txn("2026-03-04");
    const result = findForecastStart(netflix, [weaker, best], {
      anchorMonth: "2026-03",
    });
    expect(result.evidence.map((t) => t.id)).to.deep.equal([best.id]);
  });

  it("does not walk one-time forecasts", () => {
    const result = findForecastStart(
      { ...netflix, frequency: "once" },
      [txn("2026-03-04"), txn("2026-02-04")],
      { anchorMonth: "2026-03" },
    );
    expect(result).to.deep.equal({ startMonth: "2026-03", evidence: [] });
  });

  it("walks an every-N-months item back by its own interval (#1532)", () => {
    const water = { ...netflix, frequency: "every_n_months", interval_months: 2 };
    const history = [txn("2026-03-10"), txn("2026-01-10"), txn("2025-11-10"), txn("2025-08-10")];
    const result = findForecastStart(water, history, { anchorMonth: "2026-03" });
    expect(result.startMonth).to.equal("2025-11");
    expect(months(result)).to.deep.equal(["2026-03", "2026-01", "2025-11"]);
  });

  it("reads a stored every-N item (monthly with an interval) the same way (#1532)", () => {
    const water = { ...netflix, frequency: "monthly", interval_months: 2 };
    const history = [txn("2026-02-10"), txn("2025-12-10")];
    const result = findForecastStart(water, history, { anchorMonth: "2026-03" });
    expect(result.startMonth).to.equal("2025-12");
  });
});
