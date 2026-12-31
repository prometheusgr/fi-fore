// #1015: which irregular plan items name a Cash dip or a Mix bucket.
const { expect } = require("chai");
const {
  CASH_DIP_ITEM_COUNT,
  MIX_DRIVER_MIN_SHARE,
  cashDipNotes,
  bucketDrivers,
  irregularCharges,
} = require("../dist/services/comingUp");
const { frequencyWord } = require("../dist/views/components/ComingUp");

const item = (month, label, amount, frequency = "yearly", category = label) => ({
  forecastId: 1,
  month,
  label,
  category,
  amount,
  frequency,
});

describe("comingUp helpers (#1015)", () => {
  describe("cashDipNotes", () => {
    it("names the top items of a month whose plan net is negative", () => {
      const items = [
        item("2026-12", "Property tax", 3200),
        item("2026-12", "Car insurance", 900),
        item("2026-12", "Gifts", 400, "once"),
        item("2027-01", "Travel", 1500, "once"),
      ];
      const notes = cashDipNotes(items, { "2026-12": -2500, "2027-01": 800 });

      expect(CASH_DIP_ITEM_COUNT).to.equal(2);
      expect(notes).to.deep.equal([
        { month: "2026-12", items: [items[0], items[1]] },
      ]);
    });

    it("leaves a dip with no irregular item unnamed", () => {
      expect(cashDipNotes([], { "2026-12": -2500 })).to.deep.equal([]);
    });
  });

  describe("bucketDrivers", () => {
    it("names an item that is a large share of its bucket's plan", () => {
      const tax = { ...item("2026-12", "Property tax", 3200), bucket: "Needs" };
      const gift = { ...item("2026-12", "Gifts", 100, "once"), bucket: "Wants" };

      const drivers = bucketDrivers([tax, gift], { needs: 6000, wants: 1500 });

      expect(MIX_DRIVER_MIN_SHARE).to.be.within(0, 1);
      expect(drivers).to.deep.equal([tax]);
    });

    it("ignores a bucket with no planned spend", () => {
      const tax = { ...item("2026-12", "Property tax", 3200), bucket: "Needs" };
      expect(bucketDrivers([tax], {})).to.deep.equal([]);
    });
  });

  describe("every-N-months items (#1362)", () => {
    const water = { id: 3, category: "Utilities", notes: "Water", amount: -80, frequency: "monthly", interval_months: 2, target_month: "2026-11" };
    const rent = { id: 4, category: "Rent", amount: -2000, frequency: "monthly", target_month: "2026-01" };
    const month = { month: "2026-11", income: { total: 0, items: [] }, expenses: { total: -2080, items: [water, rent] }, netForecast: -2080 };

    it("counts an every-2-months bill as irregular and names its repeat", () => {
      const charges = irregularCharges(month);

      expect(charges.map((charge) => charge.label)).to.deep.equal(["Water"]);
      expect(frequencyWord(charges[0])).to.equal("every 2 months");
    });
  });
});
