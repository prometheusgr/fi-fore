const { expect } = require("chai");
const { formatDateLocal, formatShortDate } = require("../dist/utils/dateUtils");
const { pinTimezone } = require("./helpers/pinTimezone");

// The reference is the platform formatter the helpers used to call for every row (#2371).
function reference(dateStr, options) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", options);
}

function sweep() {
  const dates = [];
  for (let day = 0; day < 800; day += 7) {
    const d = new Date(2025, 0, 1 + day);
    dates.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  return dates.concat(["2026-03-08", "2026-03-29", "2026-11-01", "2026-10-25", "2024-02-29"]);
}

for (const zone of ["America/New_York", "Europe/Berlin", "Pacific/Auckland"]) {
  describe(`row date formatting in ${zone} (#2371)`, () => {
    pinTimezone(zone);

    it("formatShortDate matches the platform's month-day", () => {
      for (const date of sweep()) {
        expect(formatShortDate(date), date).to.equal(reference(date, { month: "short", day: "numeric" }));
      }
    });

    it("formatDateLocal matches the platform's month-day-year", () => {
      for (const date of sweep()) {
        expect(formatDateLocal(date), date).to.equal(reference(date, { year: "numeric", month: "short", day: "numeric" }));
      }
    });
  });
}

describe("row date formatting cost (#2371)", () => {
  it("builds no formatter per call: a month's rows call these thousands of times", () => {
    const original = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleDateString = () => {
      throw new Error("toLocaleDateString called per row");
    };
    try {
      expect(formatShortDate("2026-11-05")).to.equal("Nov 5");
      expect(formatDateLocal("2026-11-05")).to.equal("Nov 5, 2026");
    } finally {
      Date.prototype.toLocaleDateString = original;
    }
  });

  it("keeps the old fallbacks", () => {
    expect(formatShortDate("")).to.equal("");
    expect(formatShortDate("bogus")).to.equal("bogus");
  });
});
