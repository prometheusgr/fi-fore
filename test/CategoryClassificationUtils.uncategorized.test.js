const { expect } = require("chai");
const {
  isUncategorized,
  countsAsIncome,
} = require("../dist/utils/CategoryClassificationUtils");

describe("One uncategorized rule (#1501)", () => {
  const income = new Set(["Income", "Salary"]);

  it("reads a missing, blank or Uncategorized name in any case as uncategorized", () => {
    for (const name of [null, undefined, "", "  ", "Uncategorized", "uncategorized", " UNCATEGORIZED "]) {
      expect(isUncategorized(name), String(name)).to.equal(true);
    }
    expect(isUncategorized("Groceries")).to.equal(false);
    expect(isUncategorized("Uncategorized stuff")).to.equal(false);
    expect(isUncategorized(`Uncategorized${String.fromCharCode(9)}`), "SQLite TRIM keeps a tab").to.equal(false);
  });

  it("counts a row in an Income category as income whatever its sign", () => {
    expect(countsAsIncome("Salary", 100, income)).to.equal(true);
    expect(countsAsIncome("Salary", -20, income)).to.equal(true);
  });

  it("counts an untagged deposit as income until it is categorized", () => {
    expect(countsAsIncome("Uncategorized", 100, income)).to.equal(true);
    expect(countsAsIncome("", 100, income)).to.equal(true);
    expect(countsAsIncome(null, 100, income)).to.equal(true);
  });

  it("keeps an untagged charge and a refund tagged to an expense category out of income (#1502)", () => {
    expect(countsAsIncome("Uncategorized", -40, income)).to.equal(false);
    expect(countsAsIncome("Groceries", 30, income)).to.equal(false);
  });
});
