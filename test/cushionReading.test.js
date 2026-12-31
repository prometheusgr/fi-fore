// #2302: how many months of planned Needs the household's cash covers; Home's headline reads it (#2381).
const { expect } = require("chai");
const { cushionMonths, CUSHION_NEEDS_MONTHS } = require("../dist/services/cushionReading");

const rent = (amount) => ({ category: "Rent", bucket: "Needs", amount });
const food = (amount) => ({ category: "Groceries", bucket: "Needs", amount });
const movies = (amount) => ({ category: "Movies", bucket: "Wants", amount });

describe("cushionMonths (#2302)", () => {
  it("averages planned Needs over the window and divides the cash by it, to one decimal", () => {
    const months = Array.from({ length: CUSHION_NEEDS_MONTHS }, () => [rent(1500), food(500), movies(300)]);
    expect(cushionMonths(12000, months)).to.equal(6);
  });

  it("rounds months covered to one decimal", () => {
    expect(cushionMonths(4800, [[rent(2000)]])).to.equal(2.4);
  });

  it("gives no reading without planned Needs", () => {
    expect(cushionMonths(3000, [[movies(300)], []])).to.equal(null);
  });

  it("gives no reading without cash", () => {
    expect(cushionMonths(0, [[rent(1500)]])).to.equal(null);
    expect(cushionMonths(-50, [[rent(1500)]])).to.equal(null);
  });
});
