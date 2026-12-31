const { expect } = require("chai");
const { homeFlows } = require("../dist/views/home/FlowsChart");

// #1858: Home draws Months › Overview's months as income, spending and net only, one column per month.

const tree = [
  { id: 1, name: "Income", path: "Income", depth: 0, children: [{ id: 2, name: "Salary", path: "Income > Salary", depth: 1 }] },
  { id: 3, name: "Expenses", path: "Expenses", depth: 0, children: [{ id: 4, name: "Rent", path: "Expenses > Rent", depth: 1 }] },
  { id: 5, name: "Taxes", path: "Taxes", depth: 0 },
];

function overview() {
  const columns = [
    { month: "2026-09", type: "historical", label: "Sep", key: "2026-09", timeframe: "past" },
    { month: "2026-10", type: "historical", label: "Oct", key: "2026-10", timeframe: "past" },
    { month: "2026-11", type: "active", label: "Nov", key: "2026-11-active", timeframe: "present" },
    { month: "2026-11", type: "forecast", label: "Nov", key: "2026-11-forecast", timeframe: "present" },
    { month: "2026-11", type: "reconciliation", label: "Nov", key: "2026-11-reconciliation", timeframe: "present" },
    { month: "2026-12", type: "forecast", label: "Dec", key: "2026-12-forecast", timeframe: "future" },
    { month: "2027-01", type: "forecast", label: "Jan", key: "2027-01-forecast", timeframe: "future" },
  ];
  const at = (entries) => new Map(entries);
  return {
    columns,
    categoryData: new Map([
      ["Salary", at([["2026-09", 5000], ["2026-10", 5200], ["2026-11-active", 3000], ["2026-11-forecast", 5000], ["2026-12-forecast", 5000], ["2027-01-forecast", 5000]])],
      ["Rent", at([["2026-09", -2000], ["2026-10", -2100], ["2026-11-active", -2000], ["2026-11-forecast", -2500], ["2026-12-forecast", -2000], ["2027-01-forecast", -2000]])],
      ["Taxes", at([["2026-09", -300], ["2026-10", -300], ["2026-11-forecast", -300], ["2026-12-forecast", -300], ["2027-01-forecast", -300]])],
    ]),
    reconciliationData: [],
    accountBalances: new Map([["cash", at([["2026-09", 200000], ["2026-10", 203000]])]]),
    accountTypes: ["cash"],
    currentMonth: "2026-11",
    startMonth: "2026-09",
    endMonth: "2027-01",
  };
}

describe("homeFlows (#1858)", () => {
  it("gives one entry per month, this month once as Now", () => {
    const flows = homeFlows(overview(), tree);

    expect(flows.map((m) => m.month)).to.deep.equal(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(flows.map((m) => m.when)).to.deep.equal(["past", "past", "now", "plan", "plan"]);
  });

  it("past months are actual only, with spending as expenses plus tax", () => {
    const [sep] = homeFlows(overview(), tree);

    expect(sep).to.include({ incomeActual: 5000, incomePlan: 0, spendingActual: 2300, spendingPlan: 0, net: 2700 });
  });

  it("Now is actual so far with the rest of the month's plan on top, net to month end", () => {
    const now = homeFlows(overview(), tree)[2];

    expect(now).to.include({ incomeActual: 3000, incomePlan: 2000, spendingActual: 2000, spendingPlan: 800, net: 2200 });
  });

  it("Now adds no plan on a side whose actual already passed the plan", () => {
    const data = overview();
    data.categoryData.get("Salary").set("2026-11-active", 6000);

    expect(homeFlows(data, tree)[2]).to.include({ incomeActual: 6000, incomePlan: 0, net: 3200 });
  });

  it("later months are plan only", () => {
    const dec = homeFlows(overview(), tree)[3];

    expect(dec).to.include({ incomeActual: 0, incomePlan: 5000, spendingActual: 0, spendingPlan: 2300, net: 2700 });
  });

  it("has no balance", () => {
    expect(Object.keys(homeFlows(overview(), tree)[0])).to.not.include.members(["balance", "cashBalance"]);
  });
});
