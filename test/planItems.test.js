// Plan items, decisions first (#2462): each line's state for the period month, the answer card and the grouping.

const { expect } = require("chai");
const {
  averageMonthly,
  nextOccurrence,
  planLineStatus,
  suggestedByItem,
  offPlanByItem,
  filterPlanItems,
  planShowCounts,
  groupPlanLines,
  planAnswer,
  monthsLanding,
} = require("../dist/services/planItems");

const item = (over) => ({ forecast_type: "transaction", account_type: "cash", target_month: "2026-09", frequency: "monthly", ...over });

// The sample household's plan (#2413's review): $5,700 in, $3,968 planned out in December, two yearly bills.
const sample = [
  item({ id: 1, category: "Paycheck", amount: 2850 }),
  item({ id: 2, category: "Paycheck", amount: 2850 }),
  item({ id: 3, category: "Savings", amount: -400 }),
  item({ id: 4, category: "Investments", amount: -500 }),
  item({ id: 5, category: "Home Mortgage", amount: -1650 }),
  item({ id: 6, category: "Utilities", amount: -160 }),
  item({ id: 7, category: "Insurance", amount: -118 }),
  item({ id: 8, category: "Dues & Subscriptions", amount: -39 }),
  item({ id: 9, category: "Telephone", amount: -65, account_type: "credit" }),
  item({ id: 10, category: "Media", amount: -15.99, account_type: "credit" }),
  item({ id: 11, category: "Groceries", amount: -620, forecast_type: "category", account_type: "credit" }),
  item({ id: 12, category: "Gasoline/Fuel", amount: -140, forecast_type: "category", account_type: "credit" }),
  item({ id: 13, category: "Restaurants", amount: -260, forecast_type: "category", account_type: "credit" }),
  item({ id: 14, category: "Taxes", amount: -2400, frequency: "yearly", target_month: "2027-02" }),
  item({ id: 15, category: "Home Insurance", amount: -1180, frequency: "yearly", target_month: "2027-04" }),
];

const needs = ["Home Mortgage", "Utilities", "Insurance", "Telephone", "Groceries", "Gasoline/Fuel", "Taxes", "Home Insurance"];
const wants = ["Dues & Subscriptions", "Media", "Restaurants"];
const bucketing = {
  lines: [
    { bucket: "Needs", line: 50 },
    { bucket: "Wants", line: 30 },
    { bucket: "Savings", line: 20 },
  ],
  categories: new Map([
    ["Paycheck", { isIncome: true, bucket: null }],
    ["Savings", { isIncome: false, bucket: "Savings" }],
    ["Investments", { isIncome: false, bucket: "Savings" }],
    ...needs.map((name) => [name, { isIncome: false, bucket: "Needs" }]),
    ...wants.map((name) => [name, { isIncome: false, bucket: "Wants" }]),
  ]),
  fallback: "Wants",
};

const inputs = (over = {}) => ({
  month: "2026-12",
  thisMonth: "2026-12",
  statuses: new Map(),
  suggested: new Map(),
  offPlan: new Map(),
  budgetSpent: new Map(),
  ...over,
});

describe("planItems (#2462)", () => {
  describe("averageMonthly", () => {
    it("spreads a yearly bill over the year from the period month", () => {
      expect(averageMonthly(sample[13], "2026-12")).to.equal(-200);
      expect(averageMonthly(sample[4], "2026-12")).to.equal(-1650);
    });

    it("leaves a one-time line out of an average month", () => {
      expect(averageMonthly(item({ id: 99, category: "Car", amount: -900, frequency: "once", target_month: "2027-01" }), "2026-12")).to.equal(0);
    });

    it("counts a what-if line only in its scenario's months", () => {
      const gym = item({ id: 30, category: "Gym", amount: -250, scenario_id: 7, target_month: null });
      expect(averageMonthly(gym, "2027-01", { start: "2027-03", end: "2027-06" })).to.equal(-83.33);
    });
  });

  it("finds a yearly bill's next month after the period month", () => {
    expect(nextOccurrence(sample[13], "2026-12")).to.equal("2027-02");
    expect(nextOccurrence(item({ id: 1, category: "X", amount: -1, end_month: "2026-10" }), "2026-12")).to.equal(null);
  });

  describe("planLineStatus", () => {
    const groceries = sample[10];
    const drift = { direction: "over", gap: 87, average: 707, monthsRunning: 3 };

    it("reads off plan first, then a waiting match, then the month's reconciliation", () => {
      const suggestedRow = { transaction: { transaction_id: 70, description: "CITY POWER", amount: -168.31 }, forecast: { forecast_id: 11 } };
      const both = inputs({ offPlan: new Map([[11, { drift, newAmount: -707 }]]), suggested: new Map([[11, suggestedRow]]) });
      expect(planLineStatus(groceries, both)).to.deep.equal({ kind: "off-plan", drift, newAmount: -707 });
      const lastMonth = { ...both, month: "2026-11", statuses: new Map([[11, { kind: "matched", date: "2026-11-04" }]]) };
      expect(planLineStatus(groceries, lastMonth).kind).to.not.equal("off-plan");

      const waiting = inputs({ suggested: new Map([[11, suggestedRow]]), statuses: new Map([[11, { kind: "open" }]]) });
      expect(planLineStatus(groceries, waiting)).to.deep.equal({ kind: "suggested", transactionId: 70, description: "CITY POWER", amount: -168.31 });
    });

    it("carries the occurrence month on a suggested match for a delayed-in line", () => {
      const delayedRow = { transaction: { transaction_id: 71, description: "CITY POWER", amount: -168.31 }, forecast: { forecast_id: 11, delayed_from: "2026-10" } };
      const waiting = inputs({ suggested: suggestedByItem([delayedRow]), statuses: new Map([[11, { kind: "open", delayedFrom: "2026-10" }]]) });
      expect(planLineStatus(groceries, waiting)).to.deep.equal({ kind: "suggested", transactionId: 71, description: "CITY POWER", amount: -168.31, delayedFrom: "2026-10" });
    });

    it("keeps the month's own suggestion over a delayed-in one for the same line", () => {
      const own = { transaction: { transaction_id: 70 }, forecast: { forecast_id: 11 } };
      const delayed = { transaction: { transaction_id: 71 }, forecast: { forecast_id: 11, delayed_from: "2026-10" } };
      expect(suggestedByItem([own, delayed]).get(11)).to.equal(own);
      expect(suggestedByItem([delayed, own]).get(11)).to.equal(own);
    });

    it("says matched with the day, a budget line's spending, and a bill's next month", () => {
      const statuses = new Map([
        [1, { kind: "matched", date: "2026-12-03" }],
        [11, { kind: "category" }],
      ]);
      const read = inputs({ statuses, budgetSpent: new Map([[11, 236]]) });
      expect(planLineStatus(sample[0], read)).to.deep.equal({ kind: "matched", date: "2026-12-03" });
      expect(planLineStatus(groceries, read)).to.deep.equal({ kind: "budget", spent: 236, soFar: true });
      expect(planLineStatus(sample[13], read)).to.deep.equal({ kind: "not-due", next: "2027-02" });
    });

    it("says skipped before off plan: a skipped month needs no decision (#2463)", () => {
      const skipped = inputs({ offPlan: new Map([[11, { drift, newAmount: -707 }]]), statuses: new Map([[11, { kind: "cancelled" }]]) });
      expect(planLineStatus(groceries, skipped)).to.deep.equal({ kind: "skipped" });
    });

    it("says status unavailable when the month's reconciliation failed", () => {
      expect(planLineStatus(sample[0], inputs({ statuses: null }))).to.deep.equal({ kind: "unavailable" });
    });

    it("names a what-if line's what-if instead of a state", () => {
      expect(planLineStatus(item({ id: 40, category: "Car", amount: -300, scenario_id: 5 }), inputs(), "New car")).to.deep.equal({
        kind: "what-if",
        scenarioId: 5,
        scenarioName: "New car",
      });
    });
  });

  it("puts Month's drift on the one line Update plan moves", () => {
    const drift = [
      { category: "Groceries", bucket: "Needs", kind: "over", average: 707.33, plan: 620, gap: 87.33, monthsRunning: 3, since: "2026-09", months: [] },
      { category: "Restaurants", bucket: "Wants", kind: "under", average: 176, plan: 260, gap: -84, monthsRunning: 3, since: "2026-09", months: [] },
      { category: "Hobbies", bucket: "Wants", kind: "unplanned", average: 90, plan: 0, gap: 90, monthsRunning: 3, since: "2026-09", months: [] },
    ];
    const lines = offPlanByItem(sample, drift, "2026-12");
    expect([...lines.keys()]).to.deep.equal([11, 13]);
    expect(lines.get(11)).to.deep.equal({ drift: { direction: "over", gap: 87.33, average: 707.33, monthsRunning: 3 }, newAmount: -707.33 });
    expect(lines.get(13).newAmount).to.equal(-176);
  });

  it("searches a line's name, matching text and category", () => {
    const named = [item({ id: 1, category: "Utilities", title: "Power and water", amount: -160 }), item({ id: 2, category: "Media", notes: "NETFLIX", amount: -16 })];
    expect(filterPlanItems(named, { q: "water" }).map((i) => i.id)).to.deep.equal([1]);
    expect(filterPlanItems(named, { q: "netflix" }).map((i) => i.id)).to.deep.equal([2]);
    expect(filterPlanItems(named, { q: "media" }).map((i) => i.id)).to.deep.equal([2]);
    expect(filterPlanItems(named, { accountType: "credit" })).to.have.length(0);
  });

  describe("grouping", () => {
    const line = (id, status, bucket = "Needs", monthly = -100) => ({ item: item({ id, category: "X", amount: monthly }), status, monthly, bucket });
    const lines = [
      line(1, { kind: "matched" }),
      line(2, { kind: "not-due", next: "2027-02" }, "Needs", -200),
      line(3, { kind: "off-plan", drift: {}, newAmount: -707 }),
      line(4, { kind: "not-seen" }, "Wants", -40),
      line(5, { kind: "suggested", transactionId: 1, description: "", amount: -1 }, "Income", 2850),
    ];

    it("puts the lines that need a decision first, then matched, not seen yet and not due", () => {
      const groups = groupPlanLines(lines, "state");
      expect(groups.map((g) => g.key)).to.deep.equal(["decide", "matched", "not-seen", "not-due"]);
      expect(groups[0].lines.map((l) => l.item.id)).to.deep.equal([3, 5]);
    });

    it("totals each bucket's average month, Income first", () => {
      const groups = groupPlanLines(lines, "bucket");
      expect(groups.map((g) => [g.key, g.monthly])).to.deep.equal([
        ["Income", 2850],
        ["Needs", -400],
        ["Wants", -40],
      ]);
    });

    it("counts each Show chip over the lines the filters keep", () => {
      expect(planShowCounts(lines, 4)).to.deep.equal({ "off-plan": 1, suggested: 1, "not-seen": 1, matched: 1, "not-due": 1, history: 4 });
    });
  });

  describe("planAnswer, on the sample household's plan", () => {
    const answer = planAnswer(sample, [], "2026-12", bucketing);

    it("says the month's money in, planned out and yearly bills", () => {
      expect(answer.moneyIn).to.equal(5700);
      expect(Math.round(answer.plannedOut)).to.equal(3968);
      expect(Math.round(answer.leftOver)).to.equal(1732);
      expect(answer.yearlyBills).to.equal(3580);
    });

    it("splits an average month against the 50/30/20 lines, what no line spends on its own", () => {
      const { buckets, noPlanLine, moneyIn } = answer.split;
      expect(moneyIn).to.equal(5700);
      expect(buckets.map((b) => [b.bucket, Math.round(b.amount), Math.round(b.share), b.line])).to.deep.equal([
        ["Needs", 3051, 54, 50],
        ["Wants", 315, 6, 30],
        ["Savings", 900, 16, 20],
      ]);
      expect(Math.round(noPlanLine)).to.equal(1434);
    });

    it("leaves a line skipped in the month out of planned out (#2463)", () => {
      const skipped = [{ item: sample[4], status: { kind: "skipped" }, monthly: -1650 }];
      expect(Math.round(planAnswer(sample, skipped, "2026-12", bucketing).plannedOut)).to.equal(3968 - 1650);
    });

    it("has no split without a budget rule", () => {
      expect(planAnswer(sample, [], "2026-12", null).split).to.equal(null);
    });
  });

  describe("monthsLanding", () => {
    it("lists the next 12 months a line that skips months lands in, from the period month", () => {
      const quarterly = item({ id: 20, category: "Water", amount: -90, frequency: "quarterly", target_month: "2026-11" });
      expect(monthsLanding(quarterly, "2026-12")).to.deep.equal(["2027-02", "2027-05", "2027-08", "2027-11"]);
      expect(monthsLanding(item({ id: 21, category: "Gym", amount: -30, interval_months: 2, target_month: "2026-12" }), "2026-12")).to.have.length(6);
    });

    it("lists only the scenario's months for a what-if line that skips months", () => {
      const water = item({ id: 23, category: "Water", amount: -90, frequency: "quarterly", scenario_id: 7, target_month: null });
      expect(monthsLanding(water, "2027-01", { start: "2027-03", end: "2027-09" })).to.deep.equal(["2027-03", "2027-06", "2027-09"]);
    });

    it("leaves it out for a line that lands every month, once or once a year", () => {
      expect(monthsLanding(sample[0], "2026-12")).to.equal(undefined);
      expect(monthsLanding(sample[13], "2026-12")).to.equal(undefined);
      expect(monthsLanding(item({ id: 22, category: "Car", amount: -900, frequency: "once", target_month: "2027-01" }), "2026-12")).to.equal(undefined);
    });
  });
});
