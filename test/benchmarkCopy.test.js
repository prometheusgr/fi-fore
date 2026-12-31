const { expect } = require("chai");
const { assertCalibrationCopy, benchmarkFootnotes } = require("../dist/services/benchmarkCopy");
const { bandBenchmark } = require("../dist/services/incomeBand");

describe("benchmarkCopy (#615)", () => {
  const ranking = [
    "Your needs put you in the 70th percentile.",
    "Needs sit in the top percentile of your band.",
    "You spend less than 60% of households.",
    "Better than most households in your band.",
    "Worse than 3 in 4 households.",
    "Ahead of 80 percent of people like you.",
  ];
  const dollars = ["Typical needs are $3,400 a month.", "Band mean is $ 74,474.", "Spend 1,200 USD on needs."];

  ranking.forEach((line) =>
    it(`rejects ranking: ${line}`, () => {
      expect(() => assertCalibrationCopy(line)).to.throw(/calibration/);
    }),
  );

  dollars.forEach((line) =>
    it(`rejects a dollar amount: ${line}`, () => {
      expect(() => assertCalibrationCopy(line)).to.throw(/calibration/);
    }),
  );

  it("passes a plain calibration line through unchanged", () => {
    const line = "Band: the share of income a typical household in your band spends.";
    expect(assertCalibrationCopy(line)).to.equal(line);
  });

  it("every rendered footnote passes the guard, for every band", () => {
    ["q1", "q2", "q3", "q4", "q5"].forEach((band) => {
      benchmarkFootnotes(bandBenchmark(band)).forEach((line) => expect(assertCalibrationCopy(line)).to.equal(line));
    });
  });

  it("names the source and the basis, and says it is not a goal", () => {
    const [provenance] = benchmarkFootnotes(bandBenchmark("q3"));
    expect(provenance).to.include("share of income before taxes");
    expect(provenance).to.include("BLS Consumer Expenditure Survey 2024");
    expect(provenance).to.include("not a goal");
    expect(provenance).to.include("take-home");
  });

  it("carries the savings caveat once: deductions only, so a floor", () => {
    const lines = benchmarkFootnotes(bandBenchmark("q3"));
    const savings = lines.filter((line) => line.includes("Savings"));
    expect(savings).to.have.length(1);
    expect(savings[0]).to.match(/pension and Social Security deductions only/);
    expect(savings[0]).to.include("floor");
  });

  it("explains figures above 100% only for a band whose spending runs above its income", () => {
    expect(benchmarkFootnotes(bandBenchmark("q1")).join(" ")).to.include("above 100%");
    expect(benchmarkFootnotes(bandBenchmark("q3")).join(" ")).not.to.include("above 100%");
  });
});
