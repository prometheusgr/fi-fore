// Update plan (#2464): the months behind a plan line's number, and the short choice of a new amount.

const { expect } = require("chai");
const { updatePlanData } = require("../dist/services/planUpdate");

const groceries = { id: 11, category: "Groceries", amount: -620, frequency: "monthly", forecast_type: "category", account_type: "credit", target_month: "2026-09" };

// The sample household's Groceries run (#2430): three months over a $620 line.
const drift = {
  category: "Groceries",
  bucket: "Needs",
  kind: "over",
  average: 707.33,
  plan: 620,
  gap: 87.33,
  monthsRunning: 3,
  since: "2026-09",
  months: [
    { month: "2026-09", actual: 708.11, plan: 620 },
    { month: "2026-10", actual: 690.89, plan: 620 },
    { month: "2026-11", actual: 723, plan: 620 },
  ],
};

describe("updatePlanData (#2464)", () => {
  const base = { thisMonth: "2026-12", from: "2027-01" };

  it("draws the drift's months and this month so far against the plan", () => {
    const data = updatePlanData(groceries, { ...base, drift, soFar: 236.4 });
    expect(data.plan).to.equal(620);
    expect(data.bars).to.deep.equal([
      { month: "2026-09", actual: 708.11, soFar: false },
      { month: "2026-10", actual: 690.89, soFar: false },
      { month: "2026-11", actual: 723, soFar: false },
      { month: "2026-12", actual: 236.4, soFar: true },
    ]);
  });

  it("offers the average and the highest month in whole dollars, on the line's side, average first", () => {
    const data = updatePlanData(groceries, { ...base, drift, soFar: null });
    expect(data.choices).to.deep.equal([
      { key: "average", amount: -707, months: ["2026-09", "2026-11"] },
      { key: "highest", amount: -723, months: ["2026-11"] },
    ]);
    expect(data.otherAmount).to.equal(-707);
  });

  it("rounds a half dollar away from zero on either side, as Month's labels do", () => {
    const half = { ...drift, gap: 0.5, months: [{ month: "2026-11", actual: 620.5, plan: 620 }] };
    const out = updatePlanData({ ...groceries, amount: -620 }, { ...base, drift: half, soFar: null });
    expect(out.choices[0].amount).to.equal(-621);
    const income = updatePlanData({ ...groceries, amount: 620 }, { ...base, drift: { ...half, gap: -0.5 }, soFar: null });
    expect(income.choices[0].amount).to.equal(621);
  });

  it("moves an under-plan line down to its average", () => {
    const under = {
      ...drift,
      category: "Restaurants",
      kind: "under",
      average: 176,
      plan: 260,
      gap: -84,
      months: [
        { month: "2026-10", actual: 170, plan: 260 },
        { month: "2026-11", actual: 182, plan: 260 },
      ],
    };
    const data = updatePlanData({ ...groceries, id: 13, category: "Restaurants", amount: -260 }, { ...base, drift: under, soFar: null });
    expect(data.choices.map((c) => c.amount)).to.deep.equal([-176, -182]);
  });

  it("leaves the highest out when it is the average", () => {
    const one = { ...drift, average: 723, gap: 103, monthsRunning: 1, months: [{ month: "2026-11", actual: 723, plan: 620 }] };
    expect(updatePlanData(groceries, { ...base, drift: one, soFar: null }).choices.map((c) => c.key)).to.deep.equal(["average"]);
  });

  it("leads with the charge's own amount from Needs review, and shows no months without drift", () => {
    const data = updatePlanData({ ...groceries, id: 6, category: "Gasoline/Fuel", amount: -60 }, { ...base, from: "2026-12", drift: null, soFar: null, charge: -96.12 });
    expect(data.bars).to.deep.equal([]);
    expect(data.plan).to.equal(null);
    expect(data.choices).to.deep.equal([{ key: "charge", amount: -96.12, months: [] }]);
    expect(data.otherAmount).to.equal(-96.12);
    expect(data.from).to.equal("2026-12");
  });

  it("with neither drift nor charge, offers only another amount, starting at the line's own", () => {
    const data = updatePlanData(groceries, { ...base, drift: null, soFar: null });
    expect(data.choices).to.deep.equal([]);
    expect(data.otherAmount).to.equal(-620);
  });
});
