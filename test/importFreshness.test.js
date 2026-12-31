const { expect } = require("chai");
const {
  getImportFreshness,
  daysSinceImport,
} = require("../dist/utils/importFreshness");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("importFreshness", () => {
  const now = new Date("2026-05-22T12:00:00.000Z");

  it("returns Never when no import date is available", () => {
    expect(getImportFreshness(null, now)).to.deep.equal({
      label: "Never",
      cssClass: "freshness-never",
    });
  });

  it("returns Unknown for invalid import dates", () => {
    expect(getImportFreshness("not-a-date", now)).to.deep.equal({
      label: "Unknown",
      cssClass: "freshness-unknown",
    });
  });

  it("returns Unknown for future import dates", () => {
    expect(getImportFreshness("2026-05-23T12:00:00.000Z", now)).to.deep.equal({
      label: "Unknown",
      cssClass: "freshness-unknown",
    });
  });

  describe("zone-less SQLite timestamps west of UTC (#270)", () => {
    pinTimezone("America/Los_Angeles");

    it("treats a CURRENT_TIMESTAMP value from now as fresh", () => {
      const current = new Date();
      const sqliteNow = current.toISOString().slice(0, 19).replace("T", " ");

      expect(getImportFreshness(sqliteNow, current)).to.deep.equal({
        label: "0d ago",
        cssClass: "freshness-fresh",
      });
    });
  });

  describe("calendar days in the user's zone (#287)", () => {
    pinTimezone("America/Los_Angeles");

    it("counts an import late yesterday as 1 day, not 0", () => {
      // 06:00 UTC on Oct 14 is 23:00 on Oct 13 in Los Angeles.
      const now = new Date(2026, 9, 14, 8, 0);

      expect(getImportFreshness("2026-10-14 06:00:00", now).label).to.equal(
        "1d ago",
      );
    });

    it("counts whole days across a DST change", () => {
      // US clocks spring forward on 2026-03-08.
      expect(daysSinceImport("2026-03-07", new Date(2026, 2, 9, 12, 0))).to.equal(2);
    });

    it("returns -1 for unparseable or future imports", () => {
      const now = new Date(2026, 9, 14, 8, 0);

      expect(daysSinceImport("not-a-date", now)).to.equal(-1);
      expect(daysSinceImport("2026-10-14 16:00:00", now)).to.equal(-1);
    });
  });
});
