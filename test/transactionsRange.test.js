const { expect } = require("chai");
const { showGroupOf, countByShow, rowsShown, rangeTotals } = require("../dist/services/transactionsRange");

// #2429: the Transactions page's Show chips and range line, read from #2428's status tags.

const row = (id, extra = {}) => ({ id, date: "2026-12-10", amount: -10, category: "Groceries", transfer_id: null, ...extra });

describe("transactionsRange: Show chips and the range line (#2429)", () => {
  describe("showGroupOf", () => {
    it("puts every status tag under one Show chip", () => {
      expect(showGroupOf({ kind: "needs-review" })).to.equal("needs-review");
      expect(showGroupOf({ kind: "suggested", plan: "Rent", forecastId: 1 })).to.equal("needs-review");
      expect(showGroupOf({ kind: "transfer-suggested", direction: "to", otherAccount: "Savings", firstId: 1, secondId: 2 })).to.equal("needs-review");
      expect(showGroupOf({ kind: "not-in-plan", reviewed: true })).to.equal("not-in-plan");
      expect(showGroupOf({ kind: "matched", plan: "Rent", matchId: 1 })).to.equal("matched");
      expect(showGroupOf({ kind: "budget", budget: "Groceries" })).to.equal("budget");
      expect(showGroupOf({ kind: "transfer", direction: "to", otherAccount: "Savings", autoPaired: false })).to.equal("transfer");
    });

    it("leaves a row with no status out of every chip", () => {
      expect(showGroupOf(undefined)).to.equal(undefined);
    });
  });

  describe("countByShow", () => {
    it("counts each chip from the rows' status tags, and All from every row", () => {
      const rows = [row(1), row(2), row(3), row(4), row(5)];
      const statuses = new Map([
        [1, { kind: "needs-review" }],
        [2, { kind: "suggested", plan: "Rent", forecastId: 1 }],
        [3, { kind: "matched", plan: "Rent", matchId: 1 }],
        [4, { kind: "budget", budget: "Groceries" }],
      ]);
      expect(countByShow(rows, statuses)).to.deep.equal({
        all: 5,
        "needs-review": 2,
        "not-in-plan": 0,
        matched: 1,
        budget: 1,
        transfer: 0,
      });
    });
  });

  describe("rowsShown", () => {
    const statuses = new Map([
      [1, { kind: "matched", plan: "Rent", matchId: 1 }],
      [2, { kind: "not-in-plan", reviewed: false }],
    ]);

    it("keeps every row when no chip is picked", () => {
      expect(rowsShown([row(1), row(2), row(3)], statuses, undefined).map((r) => r.id)).to.deep.equal([1, 2, 3]);
    });

    it("keeps only the picked chip's rows", () => {
      expect(rowsShown([row(1), row(2), row(3)], statuses, "matched").map((r) => r.id)).to.deep.equal([1]);
    });
  });

  describe("rangeTotals", () => {
    const income = new Set(["Salary"]);

    it("counts money in from income categories and money out from spending buckets, Savings and transfers left out", () => {
      const rows = [
        row(1, { date: "2026-11-02", amount: 3000, category: "Salary" }),
        row(2, { amount: -120, effective_rule_category_name: "Needs" }),
        row(3, { amount: -30, effective_rule_category_name: "Wants" }),
        row(4, { amount: 5, effective_rule_category_name: "Wants" }),
        row(5, { amount: -400, effective_rule_category_name: "Savings" }),
        row(6, { amount: -500, effective_rule_category_name: "Needs", transfer_id: 9 }),
        row(7, { amount: 500, category: "Salary", transfer_id: 9 }),
        row(8, { date: "2026-12-14", amount: -60, category: "Card payment", transfer_id: 10 }),
      ];
      expect(rangeTotals(rows, income)).to.deep.equal({
        count: 8,
        from: "2026-11-02",
        to: "2026-12-14",
        moneyIn: 3000,
        moneyOut: -145,
      });
    });

    it("counts an uncategorized deposit as money in, as Month's income does", () => {
      const rows = [row(1, { amount: 250, category: "Uncategorized" }), row(2, { amount: -20, category: "Uncategorized" })];
      expect(rangeTotals(rows, income)).to.include({ moneyIn: 250, moneyOut: 0 });
    });

    it("counts spending in a category with no bucket as money out, as Month's Wants holds it (#2430)", () => {
      const rows = [row(1, { amount: -60, category: "Card fee" }), row(2, { amount: 15, category: "Card fee" })];
      expect(rangeTotals(rows, income)).to.include({ moneyIn: 0, moneyOut: -60 });
    });

    it("counts every bucket but Savings and Ignore as spending", () => {
      const rows = [
        row(1, { amount: -70, effective_rule_category_name: "Giving" }),
        row(2, { amount: -400, effective_rule_category_name: "Savings" }),
        row(3, { amount: -50, effective_rule_category_name: "Ignore" }),
      ];
      expect(rangeTotals(rows, income).moneyOut).to.equal(-70);
    });

    it("rounds to cents", () => {
      const rows = [row(1, { amount: -0.1, effective_rule_category_name: "Needs" }), row(2, { amount: -0.2, effective_rule_category_name: "Needs" })];
      expect(rangeTotals(rows, income).moneyOut).to.equal(-0.3);
    });

    it("has no dates for an empty range", () => {
      expect(rangeTotals([], income)).to.deep.equal({ count: 0, from: null, to: null, moneyIn: 0, moneyOut: 0 });
    });
  });
});
