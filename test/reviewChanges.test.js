// What changed in a month in review since its last version (#2633).

const { expect } = require("chai");
const { reviewSnapshot, reviewChanges, hasChanges } = require("../dist/services/reviewChanges");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: null });
const line = (category, gap) => ({ category, bucket: "Wants", actual: 0, plan: 0, gap, unplanned: false });
const missed = (name, amount, income = false) => ({ name, category: "Bills", due: null, month: "2026-11", amount, income });

function review(fields = {}) {
  return {
    actual: flows(8000, 6120),
    unplanned: { count: 3, amount: 212.345 },
    over: [line("Dining", 130)],
    under: [line("Groceries", 110)],
    missed: [missed("Car insurance", 118)],
    ...fields,
  };
}

describe("What changed in a month in review (#2633)", function () {
  describe("reviewSnapshot", function () {
    it("keeps the totals and each list's names and amounts, in cents, and nothing else", function () {
      expect(reviewSnapshot(review())).to.deep.equal({
        moneyIn: 8000,
        spent: 6120,
        saved: 1880,
        unplanned: 212.35,
        over: [{ name: "Dining", amount: 130 }],
        under: [{ name: "Groceries", amount: 110 }],
        missed: [{ name: "Car insurance", amount: 118, income: false }],
      });
    });

    it("counts a month with no figures as zeros", function () {
      expect(reviewSnapshot(review({ actual: null }))).to.include({ moneyIn: 0, spent: 0, saved: 0 });
    });
  });

  describe("reviewChanges", function () {
    const before = reviewSnapshot(review());

    it("finds nothing when the review reads the same", function () {
      const changes = reviewChanges(before, reviewSnapshot(review()));
      expect(changes).to.deep.equal({ totals: [], lines: [] });
      expect(hasChanges(changes)).to.equal(false);
    });

    it("says a missed charge arrived and spent moved by its amount", function () {
      const after = reviewSnapshot(review({ actual: flows(8000, 6238), missed: [] }));
      const changes = reviewChanges(before, after);
      expect(changes.totals).to.deep.equal([
        { total: "spent", change: 118 },
        { total: "saved", change: -118 },
      ]);
      expect(changes.lines).to.deep.equal([{ list: "missed", name: "Car insurance", amount: 118, income: false, entered: false }]);
      expect(hasChanges(changes)).to.equal(true);
    });

    it("lists lines that entered and left over plan, under plan and missed, left first in each list", function () {
      const after = reviewSnapshot(
        review({
          over: [line("Gifts", 120)],
          under: [line("Groceries", 140), line("Fuel", 60)],
          missed: [missed("Car insurance", 118), missed("Paycheck", 2000, true)],
        }),
      );
      expect(reviewChanges(before, after).lines).to.deep.equal([
        { list: "missed", name: "Paycheck", amount: 2000, income: true, entered: true },
        { list: "over", name: "Dining", amount: 130, entered: false, income: false },
        { list: "over", name: "Gifts", amount: 120, entered: true, income: false },
        { list: "under", name: "Fuel", amount: 60, entered: true, income: false },
      ]);
    });

    it("leaves out a total that moved by less than a dollar, as whole-dollar figures show it", function () {
      const after = reviewSnapshot(review({ actual: flows(8000.4, 6120.4), unplanned: { count: 4, amount: 252.35 } }));
      expect(reviewChanges(before, after).totals).to.deep.equal([{ total: "unplanned", change: 40 }]);
    });

    it("counts two missed items of one name as two, so one of them arriving still shows", function () {
      const twice = reviewSnapshot(review({ missed: [missed("Car insurance", 118), missed("Car insurance", 118)] }));
      expect(reviewChanges(twice, before).lines).to.deep.equal([{ list: "missed", name: "Car insurance", amount: 118, income: false, entered: false }]);
      expect(reviewChanges(before, twice).lines).to.deep.equal([{ list: "missed", name: "Car insurance", amount: 118, income: false, entered: true }]);
    });
  });
});
