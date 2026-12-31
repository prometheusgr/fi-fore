const { expect } = require("chai");
const { groupByMerchant } = require("../dist/utils/rulePattern");

const groupMerchantDescriptions = (descriptions) =>
  groupByMerchant(descriptions, (d) => d).map(({ pattern, count }) => ({ pattern, count }));

describe("groupByMerchant over descriptions (#769)", () => {
  it("groups rows by their suggested pattern, so date variants are one merchant", () => {
    const groups = groupMerchantDescriptions([
      "VONS #2103 05/12",
      "VONS #2103 05/19",
      "vons #2103 05/26",
      "NETFLIX.COM",
    ]);
    expect(groups).to.deep.equal([
      { pattern: "VONS", count: 3 },
      { pattern: "NETFLIX.COM", count: 1 },
    ]);
  });

  it("orders by row count, most rows first, then by name", () => {
    const groups = groupMerchantDescriptions([
      "RALPHS 05/01",
      "RALPHS 05/08",
      "VONS 05/01",
      "VONS 05/08",
      "VONS 05/15",
      "ALDI 05/01",
    ]);
    expect(groups.map((g) => [g.pattern, g.count])).to.deep.equal([
      ["VONS", 3],
      ["RALPHS", 2],
      ["ALDI", 1],
    ]);
  });

  it("keeps similar merchants separate when the suggestions differ", () => {
    const groups = groupMerchantDescriptions(["VON", "VONS #123"]);
    expect(groups).to.deep.equal([
      { pattern: "VON", count: 1 },
      { pattern: "VONS", count: 1 },
    ]);
  });

  it("groups rows with no description under an empty pattern", () => {
    expect(groupMerchantDescriptions(["", "  ", "VONS 05/01"])).to.deep.equal([
      { pattern: "", count: 2 },
      { pattern: "VONS", count: 1 },
    ]);
  });

  it("returns nothing for no rows", () => {
    expect(groupMerchantDescriptions([])).to.deep.equal([]);
  });
});

describe("groupByMerchant reads the matcher's noise rules (#1441)", () => {
  const group = groupMerchantDescriptions;

  it("groups a vendor whose month and reference number change", () => {
    const groups = group([
      "ACME INSURANCE POLICY 88213 NOV",
      "ACME INSURANCE POLICY 99104 DEC",
      "ACME INSURANCE POLICY 77001 JAN",
    ]);
    expect(groups).to.deep.equal([{ pattern: "ACME INSURANCE POLICY", count: 3 }]);
  });

  it("groups a reference number in the middle of the text", () => {
    const groups = group(["CITY WATER 4471902 UTILITY", "CITY WATER 5582013 UTILITY"]);
    expect(groups).to.deep.equal([{ pattern: "CITY WATER", count: 2 }]);
  });

  it("offers a pattern that every description of the group contains", () => {
    const descriptions = [
      "ACME INSURANCE POLICY 88213 NOV",
      "acme insurance policy 99104 dec",
      "ACME INSURANCE PMT REF 4471902",
    ];
    for (const { pattern } of group(descriptions)) {
      const members = descriptions.filter((d) => d.toLowerCase().includes(pattern.toLowerCase()));
      expect(members.length).to.be.greaterThan(0);
    }
    const [only] = group(descriptions);
    expect(descriptions.every((d) => d.toLowerCase().includes(only.pattern.toLowerCase()))).to.equal(true);
  });

  it("keeps rows apart when no pattern fits them all", () => {
    const groups = group(["TRANSFER TO SAVINGS 05/01", "PAYMENT TO SAVINGS 05/01"]);
    expect(groups.map((g) => g.pattern).sort()).to.deep.equal(["PAYMENT TO SAVINGS", "TRANSFER TO SAVINGS"]);
  });
});

describe("groupMerchantCharges says each merchant's amounts and days (#2480)", () => {
  const { groupMerchantCharges } = require("../dist/utils/rulePattern");
  const charge = (id, description, amount, date) => ({ id, description, amount, date });

  it("groups charges as the descriptions group, with the span of amounts and dates and the rows' ids", () => {
    const groups = groupMerchantCharges([
      charge(1, "GYM MEMBERSHIP 09/12", -39, "2026-09-12"),
      charge(2, "GYM MEMBERSHIP 10/12", -39, "2026-10-12"),
      charge(3, "GYM MEMBERSHIP 11/12", -39, "2026-11-12"),
      charge(4, "SHOE OUTLET #12", -100.91, "2026-09-24"),
      charge(5, "SHOE OUTLET #14", -118.87, "2026-11-24"),
    ]);
    expect(groups).to.deep.equal([
      { pattern: "GYM MEMBERSHIP", count: 3, ids: [1, 2, 3], amountLow: 39, amountHigh: 39, firstDate: "2026-09-12", lastDate: "2026-11-12" },
      { pattern: "SHOE OUTLET", count: 2, ids: [4, 5], amountLow: 100.91, amountHigh: 118.87, firstDate: "2026-09-24", lastDate: "2026-11-24" },
    ]);
  });

  it("groups exactly as the descriptions alone do", () => {
    const descriptions = ["ACME INSURANCE POLICY 88213 NOV", "ACME INSURANCE POLICY 99104 DEC", "VONS 05/01", ""];
    const charges = descriptions.map((d, i) => charge(i + 1, d, -10, "2026-01-01"));
    const byCharges = groupMerchantCharges(charges).map((g) => [g.pattern, g.count]);
    expect(byCharges).to.deep.equal(groupMerchantDescriptions(descriptions).map((g) => [g.pattern, g.count]));
  });
});
