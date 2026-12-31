const { expect } = require("chai");
const {
  unplannedRecurring,
  unplannedChargeIds,
  monthlyEquivalent,
  UNPLANNED_RECURRING_MIN_MONTHLY,
} = require("../dist/services/unplannedRecurring");

// #1469: recurring charges no plan item covers, as one reading: count, monthly total, categories largest first.

let nextId = 1;
function proposal(category, amount, frequency = "monthly", label = `${category} ${nextId}`) {
  const ids = [nextId++, nextId++, nextId++];
  return {
    key: `1|${amount < 0 ? "out" : "in"}|${label.toLowerCase()}`,
    label,
    category,
    accountId: 1,
    accountName: "Checking",
    accountType: "cash",
    frequency,
    amount,
    startMonth: "2026-12",
    evidence: ids.map((id, i) => ({ id, date: `2026-0${7 + i}-09`, amount })),
    matched: false,
  };
}

describe("unplannedRecurring (#1469)", () => {
  it("states the count, the monthly total and each category's charges, largest first", () => {
    const reading = unplannedRecurring([
      proposal("Storage", -2.99),
      proposal("Software", -20),
      proposal("Storage", -9.99),
      proposal("Software", -15),
      proposal("Software", -12),
      proposal("Software", -10),
    ]);
    expect(reading.count).to.equal(6);
    expect(reading.monthly).to.be.closeTo(69.98, 0.001);
    expect(reading.parts.map(({ category, count }) => ({ category, count }))).to.deep.equal([
      { category: "Software", count: 4 },
      { category: "Storage", count: 2 },
    ]);
    expect(reading.parts[0].monthly).to.equal(57);
    expect(reading.parts[0].categories).to.deep.equal(["Software"]);
  });

  it("orders by monthly money, not by count", () => {
    const reading = unplannedRecurring([proposal("Streaming", -8), proposal("Streaming", -7), proposal("Insurance", -90)]);
    expect(reading.parts.map((p) => p.category)).to.deep.equal(["Insurance", "Streaming"]);
  });

  it("counts a quarterly charge as a third and a yearly one as a twelfth of a month", () => {
    expect(monthlyEquivalent(proposal("Insurance", -300, "quarterly"))).to.equal(100);
    expect(monthlyEquivalent(proposal("Software", -120, "yearly"))).to.equal(10);
    expect(monthlyEquivalent(proposal("Software", -12, "monthly"))).to.equal(12);
  });

  it("leaves out recurring income", () => {
    const reading = unplannedRecurring([proposal("Paycheck", 2850), proposal("Software", -20)]);
    expect(reading.count).to.equal(1);
    expect(reading.parts.map((p) => p.category)).to.deep.equal(["Software"]);
  });

  it("names the three largest categories and folds the rest into other", () => {
    const reading = unplannedRecurring([
      proposal("A", -40),
      proposal("B", -30),
      proposal("C", -20),
      proposal("D", -5),
      proposal("E", -6),
    ]);
    expect(reading.parts.map((p) => [p.category, p.count])).to.deep.equal([
      ["A", 1],
      ["B", 1],
      ["C", 1],
      ["other", 2],
    ]);
    expect(reading.parts[3].categories).to.deep.equal(["E", "D"]);
  });

  it("says nothing when the monthly total is under the threshold, or there is nothing", () => {
    expect(unplannedRecurring([])).to.equal(null);
    expect(unplannedRecurring([proposal("Software", -(UNPLANNED_RECURRING_MIN_MONTHLY - 1))])).to.equal(null);
    expect(unplannedRecurring([proposal("Software", -UNPLANNED_RECURRING_MIN_MONTHLY)])).to.not.equal(null);
  });

  it("gives the transactions behind the charges in the named categories", () => {
    const software = proposal("Software", -20);
    const storage = proposal("Storage", -3);
    const income = proposal("Software", 500);
    const ids = unplannedChargeIds([software, storage, income], ["Software"]);
    expect(ids).to.deep.equal(software.evidence.map((e) => e.id));
  });
});
