const { expect } = require("chai");
const {
  parseDbTimestamp,
  toLocalDateString,
} = require("../dist/utils/dateUtils");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("dateUtils DB timestamps (#288)", () => {
  pinTimezone("America/Los_Angeles");

  describe("parseDbTimestamp", () => {
    it("reads a zone-less SQLite CURRENT_TIMESTAMP as UTC", () => {
      expect(parseDbTimestamp("2026-10-13 03:46:54").toISOString()).to.equal(
        "2026-10-13T03:46:54.000Z",
      );
    });

    it("leaves timestamps with an explicit zone unchanged", () => {
      expect(
        parseDbTimestamp("2026-10-13T03:46:54.000Z").toISOString(),
      ).to.equal("2026-10-13T03:46:54.000Z");
    });

    it("reads a date-only string as local midnight, not UTC", () => {
      const parsed = parseDbTimestamp("2026-10-13");
      expect(parsed.getFullYear()).to.equal(2026);
      expect(parsed.getMonth()).to.equal(9);
      expect(parsed.getDate()).to.equal(13);
      expect(parsed.getHours()).to.equal(0);
    });

    it("returns null for unparseable values", () => {
      expect(parseDbTimestamp("not-a-date")).to.equal(null);
    });
  });

  describe("toLocalDateString", () => {
    it("formats the local calendar day", () => {
      expect(toLocalDateString(new Date("2026-10-13T03:46:54.000Z"))).to.equal(
        "2026-10-12",
      );
    });
  });
});

describe("formatMonthDisplay (#2319)", () => {
  const { formatMonthDisplay } = require("../dist/utils/dateUtils");

  it("names the month alone for a table already headed by its year", () => {
    expect(formatMonthDisplay("2030-03", "name")).to.equal("March");
    expect(formatMonthDisplay("2030-03", "long")).to.equal("March 2030");
  });
});

describe("withMonthsBetween (#2389)", () => {
  const { withMonthsBetween } = require("../dist/utils/dateUtils");

  it("adds every month of the span to the listed ones, newest first, once", () => {
    expect(withMonthsBetween(["2026-10", "2026-12"], "2026-12", "2027-02")).to.deep.equal(["2027-02", "2027-01", "2026-12", "2026-10"]);
  });

  it("keeps the listed months when the span is empty", () => {
    expect(withMonthsBetween(["2026-10"], "2027-01", "2026-12")).to.deep.equal(["2026-10"]);
  });
});
