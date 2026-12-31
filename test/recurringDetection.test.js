const { expect } = require("chai");
const {
  detectRecurring,
  detectCadence,
  amountsStable,
  proposedAmount,
  startMonthFor,
  isExcludedRow,
  proposalKey,
  isCoveredByPlan,
  budgetedCategoryKeys,
  RECURRING_MIN_OCCURRENCES,
  RECURRING_AMOUNT_TOLERANCE,
  RECURRING_GAP_TOLERANCE_DAYS,
} = require("../dist/services/recurringDetection");

// #507: deterministic, explainable recurring detection over imported history.

let nextId = 1;
function row(date, amount, description = "NETFLIX.COM 4521", extra = {}) {
  return {
    id: nextId++,
    date,
    description,
    amount,
    category: "Media",
    accountId: 1,
    accountName: "Chase Checking",
    accountType: "cash",
    matched: false,
    ...extra,
  };
}

function monthlyRows(dates, amount = -15.99, description, extra) {
  return dates.map((date) => row(date, amount, description, extra));
}

const NOV = "2026-11";

describe("recurringDetection (#507)", () => {
  describe("constants", () => {
    it("names every threshold", () => {
      expect(RECURRING_MIN_OCCURRENCES).to.deep.equal({ monthly: 3, quarterly: 3, yearly: 2 });
      expect(RECURRING_AMOUNT_TOLERANCE).to.equal(0.2);
      expect(RECURRING_GAP_TOLERANCE_DAYS).to.equal(4);
    });
  });

  describe("detectCadence", () => {
    it("reads monthly charges across month ends of 28, 30 and 31 days", () => {
      expect(detectCadence(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"])).to.equal("monthly");
    });

    it("tolerates a weekend shift either side", () => {
      expect(detectCadence(["2026-05-01", "2026-06-03", "2026-06-30", "2026-08-03"])).to.equal("monthly");
    });

    it("refuses irregular gaps", () => {
      expect(detectCadence(["2026-01-05", "2026-02-20", "2026-03-01", "2026-04-28"])).to.equal(null);
    });

    it("refuses a skipped month inside a monthly run", () => {
      expect(detectCadence(["2026-01-05", "2026-02-05", "2026-04-05", "2026-05-05"])).to.equal(null);
    });

    it("refuses weekly spending", () => {
      expect(detectCadence(["2026-01-02", "2026-01-09", "2026-01-16", "2026-01-23"])).to.equal(null);
    });

    it("reads quarterly charges", () => {
      expect(detectCadence(["2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"])).to.equal("quarterly");
    });

    it("reads yearly charges across a leap day", () => {
      expect(detectCadence(["2024-02-29", "2025-02-28"])).to.equal("yearly");
      expect(detectCadence(["2023-03-01", "2024-02-29"])).to.equal("yearly");
    });

    it("needs the minimum occurrences for the cadence", () => {
      expect(detectCadence(["2026-01-05", "2026-02-05"])).to.equal(null);
      expect(detectCadence(["2026-01-15", "2026-04-15"])).to.equal(null);
      expect(detectCadence(["2025-06-01"])).to.equal(null);
    });

    it("refuses two charges on one day", () => {
      expect(detectCadence(["2026-01-05", "2026-01-05", "2026-02-05", "2026-03-05"])).to.equal(null);
    });
  });

  describe("amountsStable and proposedAmount", () => {
    it("holds a fixed amount and a bill that moves with usage", () => {
      expect(amountsStable([-15.99, -15.99, -15.99])).to.equal(true);
      expect(amountsStable([-150, -170, -140, -160])).to.equal(true);
    });

    it("holds one price change", () => {
      expect(amountsStable([-15.99, -15.99, -15.99, -17.99, -17.99])).to.equal(true);
    });

    it("refuses spending that swings wider than the tolerance", () => {
      expect(amountsStable([-40, -120, -75, -60])).to.equal(false);
    });

    it("proposes the middle of the last three charges, so a price change carries through", () => {
      expect(proposedAmount([-15.99, -15.99, -15.99, -17.99, -17.99])).to.equal(-17.99);
      expect(proposedAmount([-150, -182, -138, -160])).to.equal(-160);
    });
  });

  describe("startMonthFor", () => {
    it("starts a monthly item in the current month", () => {
      expect(startMonthFor("2026-10-12", "monthly", NOV)).to.equal(NOV);
    });

    it("keeps a quarterly or yearly item on its cycle", () => {
      expect(startMonthFor("2026-10-15", "quarterly", NOV)).to.equal("2027-01");
      expect(startMonthFor("2026-11-02", "quarterly", NOV)).to.equal(NOV);
      expect(startMonthFor("2026-03-01", "yearly", NOV)).to.equal("2027-03");
    });
  });

  describe("isExcludedRow", () => {
    it("excludes card payments and transfers by their words", () => {
      expect(isExcludedRow(row("2026-01-01", -500, "CHASE CREDIT CARD PAYMENT"))).to.equal(true);
      expect(isExcludedRow(row("2026-01-01", -500, "Card Payment"))).to.equal(true);
      expect(isExcludedRow(row("2026-01-01", -400, "Transfer to Rainy Day Savings"))).to.equal(true);
      expect(isExcludedRow(row("2026-01-01", -400, "Online xfer to savings"))).to.equal(true);
      expect(isExcludedRow(row("2026-01-01", -400, "Savings", { category: "Transfers" }))).to.equal(true);
    });

    it("excludes a credit on a card, which is a payment or a refund", () => {
      expect(isExcludedRow(row("2026-01-01", 500, "AUTOMATIC PAYMENT - THANK", { accountType: "credit" }))).to.equal(true);
    });

    it("keeps an ordinary bill paid by autopay", () => {
      expect(isExcludedRow(row("2026-01-01", -82, "PG&E AUTOPAY"))).to.equal(false);
    });
  });

  describe("proposalKey", () => {
    it("ignores store numbers, case and trailing dates, so a price change keeps the key", () => {
      const a = proposalKey(row("2026-01-01", -15.99, "NETFLIX.COM 4521"));
      const b = proposalKey(row("2026-02-01", -17.99, "Netflix.com 9932"));
      expect(a).to.equal(b);
    });

    it("tells accounts and directions apart", () => {
      const base = proposalKey(row("2026-01-01", -10, "GYM"));
      expect(proposalKey(row("2026-01-01", -10, "GYM", { accountId: 2 }))).to.not.equal(base);
      expect(proposalKey(row("2026-01-01", 10, "GYM"))).to.not.equal(base);
    });
  });

  describe("detectRecurring", () => {
    it("proposes a monthly subscription with the dates and amounts behind it", () => {
      const rows = monthlyRows(["2026-07-09", "2026-08-09", "2026-09-09", "2026-10-09"]);
      const [proposal, ...rest] = detectRecurring(rows, NOV);

      expect(rest).to.have.length(0);
      expect(proposal).to.include({ label: "NETFLIX.COM", category: "Media", frequency: "monthly", amount: -15.99, startMonth: NOV, accountName: "Chase Checking", accountType: "cash" });
      expect(proposal.evidence).to.deep.equal(
        rows.map((r) => ({ id: r.id, date: r.date, amount: -15.99 })),
      );
    });

    it("proposes a monthly paycheck as income", () => {
      const rows = monthlyRows(["2026-08-01", "2026-09-01", "2026-10-01"], 2850, "Payroll Deposit", { category: "Paycheck" });
      expect(detectRecurring(rows, NOV)).to.have.length(1);
      expect(detectRecurring(rows, NOV)[0].amount).to.equal(2850);
    });

    it("skips a one-off and a merchant whose name varies each time", () => {
      const rows = [
        row("2026-09-14", -900, "Furniture Barn"),
        row("2026-08-03", -20, "Corner Cafe"),
        row("2026-09-03", -20, "Taco Window"),
        row("2026-10-03", -20, "Bagel Hut"),
      ];
      expect(detectRecurring(rows, NOV)).to.deep.equal([]);
    });

    it("skips spending that recurs monthly but swings in amount", () => {
      const rows = [row("2026-08-05", -40, "HARDWARE"), row("2026-09-05", -120, "HARDWARE"), row("2026-10-05", -75, "HARDWARE")];
      expect(detectRecurring(rows, NOV)).to.deep.equal([]);
    });

    it("skips a charge that stopped: no occurrence within a cycle of the account's newest row", () => {
      const rows = [
        ...monthlyRows(["2026-01-09", "2026-02-09", "2026-03-09"]),
        row("2026-10-20", -30, "Groceries R Us"),
      ];
      expect(detectRecurring(rows, NOV)).to.deep.equal([]);
    });

    it("skips an uncategorized group", () => {
      const rows = monthlyRows(["2026-08-09", "2026-09-09", "2026-10-09"], -15.99, "NETFLIX", { category: "Uncategorized" });
      expect(detectRecurring(rows, NOV)).to.deep.equal([]);
    });

    it("skips transfers and card payments", () => {
      const rows = [
        ...monthlyRows(["2026-08-25", "2026-09-25", "2026-10-25"], -1200, "Card Payment"),
        ...monthlyRows(["2026-08-25", "2026-09-25", "2026-10-25"], 1200, "PAYMENT THANK YOU", { accountId: 2, accountType: "credit" }),
      ];
      expect(detectRecurring(rows, NOV)).to.deep.equal([]);
    });

    it("proposes a yearly renewal on its month", () => {
      const rows = [row("2025-03-02", -99, "AMAZON PRIME", { category: "Shopping" }), row("2026-03-01", -99, "AMAZON PRIME", { category: "Shopping" })];
      const [proposal] = detectRecurring(rows, NOV);
      expect(proposal).to.include({ frequency: "yearly", startMonth: "2027-03", amount: -99 });
    });

    it("names the latest category when a bill was refiled", () => {
      const rows = [
        row("2026-08-12", -160, "City Power", { category: "Bills" }),
        row("2026-09-12", -150, "City Power", { category: "Utilities" }),
        row("2026-10-12", -170, "City Power", { category: "Utilities" }),
      ];
      expect(detectRecurring(rows, NOV)[0].category).to.equal("Utilities");
    });

    it("reports whether any occurrence is already matched to a plan item", () => {
      const rows = monthlyRows(["2026-08-09", "2026-09-09"]);
      rows.push(row("2026-10-09", -15.99, "NETFLIX.COM 4521", { matched: true }));
      expect(detectRecurring(rows, NOV)[0].matched).to.equal(true);
    });
  });

  describe("budgetedCategoryKeys", () => {
    it("counts a budgeted category and every category under it, in any spelling", () => {
      const categories = [
        { id: 1, name: "Home", parent_id: null },
        { id: 2, name: "Utilities", parent_id: 1 },
        { id: 3, name: "Water", parent_id: 2 },
        { id: 4, name: "Media", parent_id: null },
      ];
      expect([...budgetedCategoryKeys(categories, ["home "])].sort()).to.deep.equal(["home", "utilities", "water"]);
    });
  });

  describe("isCoveredByPlan", () => {
    const proposal = detectRecurring(monthlyRows(["2026-08-09", "2026-09-09", "2026-10-09"], -15.99, "NETFLIX.COM"), NOV)[0];
    const plan = (extra) => ({ id: 1, category: "Media", amount: -15.99, frequency: "monthly", notes: "Netflix", account_type: "cash", forecast_type: "transaction", ...extra });

    it("covers a proposal a plan item already matches", () => {
      expect(isCoveredByPlan(proposal, [plan()], new Set())).to.equal(true);
    });

    it("leaves a proposal another bill in the same category does not match", () => {
      expect(isCoveredByPlan(proposal, [plan({ amount: -120, notes: "Cable TV" })], new Set())).to.equal(false);
    });

    it("covers a proposal whose category a category budget already counts", () => {
      expect(isCoveredByPlan(proposal, [], new Set(["media"]))).to.equal(true);
    });

    it("covers a proposal an occurrence of which is matched", () => {
      expect(isCoveredByPlan({ ...proposal, matched: true }, [], new Set())).to.equal(true);
    });
  });
});
