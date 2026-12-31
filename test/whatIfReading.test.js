// What-if's answer line and each split's change read whatever the figures say (#2466).

const { expect } = require("chai");
const { whatIfAnswer, splitChange, lineMonths } = require("../dist/services/whatIfReading");

const split = (needs, wants, savings) => [
  { bucket: "Needs", share: needs, line: 50 },
  { bucket: "Wants", share: wants, line: 30 },
  { bucket: "Savings", share: savings, line: 20 },
];

function figures(overrides = {}) {
  return {
    takesMonthly: 0,
    leftMonthly: 1434,
    from: null,
    split: { before: split(54, 6, 40), after: split(54, 6, 40) },
    upFront: 0,
    paidBackBy: null,
    netWorth: [],
    yearlyNetWorth: { 2026: 50000, 2036: 94456 },
    belowZeroYear: null,
    ...overrides,
  };
}

function effects({ whatIfs = [], together = null, plan = figures() } = {}) {
  return { thisMonth: "2026-12", plan, whatIfs, together };
}

const whatIf = (scenarioId, name, overrides) => ({ scenarioId, name, inPlan: false, ...figures(overrides) });

describe("whatIfAnswer (#2466)", () => {
  it("reads the plan alone when nothing is chosen", () => {
    expect(whatIfAnswer(effects())).to.deep.equal({
      subject: { kind: "plan" },
      leftMonthly: 1434,
      from: null,
      belowZeroYear: null,
      lastYear: 2036,
      lastNetWorth: 94456,
      versusPlan: null,
    });
  });

  it("reads Together when it is there, short every month from the month it starts, and the year below $0", () => {
    const answer = whatIfAnswer(
      effects({
        whatIfs: [whatIf(1, "A car", {}), whatIf(3, "A child", {})],
        together: { scenarioIds: [1, 3], ...figures({ leftMonthly: -266, from: "2027-10", belowZeroYear: 2030, yearlyNetWorth: { 2026: 50000, 2036: -151493 } }) },
      }),
    );
    expect(answer.subject).to.deep.equal({ kind: "together", names: ["A car", "A child"] });
    expect(answer).to.include({ leftMonthly: -266, from: "2027-10", belowZeroYear: 2030, lastNetWorth: -151493, versusPlan: -245949 });
  });

  it("reads the first chosen what-if without Together, and a net worth that never falls below $0", () => {
    const answer = whatIfAnswer(effects({ whatIfs: [whatIf(1, "A car", { leftMonthly: 954, from: "2027-03", yearlyNetWorth: { 2036: 347000 } })] }));
    expect(answer.subject).to.deep.equal({ kind: "one", name: "A car" });
    expect(answer).to.include({ belowZeroYear: null, lastYear: 2036, lastNetWorth: 347000, versusPlan: 347000 - 94456 });
  });

  it("leaves out a start month that is this month or past", () => {
    const answer = whatIfAnswer(effects({ whatIfs: [whatIf(1, "A car", { from: "2026-12" })] }));
    expect(answer.from).to.equal(null);
  });
});

describe("splitChange (#2466)", () => {
  it("names the bucket that moves most, against its standard", () => {
    expect(splitChange({ before: split(54, 6, 40), after: split(62, 6, 32) })).to.deep.equal({
      bucket: "Needs",
      before: 54,
      after: 62,
      line: 50,
      isFloor: false,
      crosses: false,
      from: null,
    });
  });

  it("names the month a bucket crosses its standard, and none when it doesn't cross (#2579)", () => {
    const crossing = splitChange({ before: split(54, 6, 40), after: split(47, 6, 47) }, "2027-03");
    expect(crossing).to.include({ bucket: "Needs", crosses: true, from: "2027-03" });
    expect(splitChange({ before: split(54, 6, 40), after: split(52, 6, 42) }, "2027-03")).to.include({ crosses: false });
    expect(splitChange({ before: split(45, 6, 49), after: split(55, 6, 39) }, null)).to.include({ crosses: true, from: null });
  });

  it("reads Savings as a floor", () => {
    expect(splitChange({ before: split(40, 20, 40), after: split(40, 20, 15) })).to.include({ bucket: "Savings", isFloor: true });
  });

  it("is null when no bucket moves a whole point, or with no money in", () => {
    expect(splitChange({ before: split(54, 6, 40), after: split(54.3, 6, 39.7) })).to.equal(null);
    expect(splitChange({ before: split(null, null, null), after: split(null, null, null) })).to.equal(null);
  });
});

describe("lineMonths (#2466)", () => {
  const scenario = { id: 1, name: "A child", is_active: false, start_month: "2027-07", end_month: "2032-12" };

  it("clips a line's own months to its what-if's", () => {
    expect(lineMonths({ frequency: "monthly", target_month: "2027-10", end_month: "2032-08" }, scenario)).to.deep.equal({ from: "2027-10", until: "2032-08" });
    expect(lineMonths({ frequency: "monthly", target_month: "2027-01" }, scenario)).to.deep.equal({ from: "2027-07", until: "2032-12" });
    expect(lineMonths({ frequency: "monthly", target_month: "2027-10" }, { ...scenario, end_month: undefined })).to.deep.equal({ from: "2027-10", until: null });
  });

  it("gives a one-time line its one month", () => {
    expect(lineMonths({ frequency: "once", target_month: "2027-08" }, scenario)).to.deep.equal({ from: "2027-08", until: "2027-08" });
  });
});
