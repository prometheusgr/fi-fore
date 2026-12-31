const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const {
  INCOME_BAND_PREFERENCE,
  INCOME_BANDS,
  bandBenchmark,
  isIncomeBand,
  loadIncomeBand,
  needsBenchmarkForBand,
  saveIncomeBand,
} = require("../dist/services/incomeBand");
const { loadNeedsFirst } = require("../dist/services/needsFirstReading");
const benchmarks = require("../src/data/benchmarks/ce-2024-us.json");

describe("incomeBand (#615)", () => {
  it("offers the five quintiles with their published lower bounds", () => {
    expect(INCOME_BANDS.map((band) => band.id)).to.deep.equal(["q1", "q2", "q3", "q4", "q5"]);
    expect(INCOME_BANDS.map((band) => band.lowerBound)).to.deep.equal([null, 29932, 57452, 94511, 155925]);
    expect(INCOME_BANDS.map((band) => band.upperBound)).to.deep.equal([29931, 57451, 94510, 155924, null]);
  });

  it("knows only q1 to q5 as a band", () => {
    expect(["q1", "q5"].every(isIncomeBand)).to.equal(true);
    expect([null, "", "q0", "q6", "third", "all"].some(isIncomeBand)).to.equal(false);
  });

  it("reads the income-rebased series for a band, never the share of expenditures", () => {
    const third = benchmarks.bands.find((band) => band.id === "third").buckets;
    expect(bandBenchmark("q3")).to.deep.equal({
      band: "q3",
      needs: third.needs.shareOfPretaxIncome,
      wants: third.wants.shareOfPretaxIncome,
      savings: third.savings.shareOfPretaxIncome,
      expendituresExceedIncome: false,
    });
  });

  it("flags a band whose reported spending runs above its reported income", () => {
    expect(bandBenchmark("q1").expendituresExceedIncome).to.equal(true);
  });

  it("has no benchmark for an unset or unknown band", () => {
    expect(bandBenchmark(null)).to.equal(null);
    expect(bandBenchmark("q9")).to.equal(null);
    expect(needsBenchmarkForBand(null)).to.equal(null);
  });

  describe("stored band", () => {
    let dbManager;
    let preferences;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("income-band"));
      await dbManager.waitUntilReady();
      preferences = createTestServices(dbManager).userPreferenceService;
    });

    beforeEach(() => dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [INCOME_BAND_PREFERENCE]));

    after(() => dbManager.close());

    it("is unset by default", async () => {
      expect(await loadIncomeBand(preferences)).to.equal(null);
    });

    it("stores the band under the preference the needs-first reading reads", async () => {
      await saveIncomeBand(preferences, "q3");
      expect(await preferences.getPreference("benchmark_income_band")).to.equal("q3");
      expect(await loadIncomeBand(preferences)).to.equal("q3");
    });

    it("clears the band so no benchmark renders", async () => {
      await saveIncomeBand(preferences, "q3");
      await saveIncomeBand(preferences, null);
      expect(await preferences.getPreference(INCOME_BAND_PREFERENCE)).to.equal(null);
      expect(await loadIncomeBand(preferences)).to.equal(null);
    });

    it("lights up the needs-first reading once a band is picked (#616)", async () => {
      const asked = [];
      const budgetRules = {
        getNeedsFirstReading: async (anchor, benchmark) => {
          asked.push({ anchor, benchmark });
          return { benchmark };
        },
      };
      const period = { first: "2026-09", last: "2026-09" };

      expect(await loadNeedsFirst(preferences, budgetRules, period, "2026-11")).to.equal(null);
      await saveIncomeBand(preferences, "q3");
      expect(await loadNeedsFirst(preferences, budgetRules, period, "2026-11")).to.deep.equal({ benchmark: 67.8 });
      expect(asked).to.deep.equal([{ anchor: "2026-09", benchmark: 67.8 }]);
    });
  });
});
