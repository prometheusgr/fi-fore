// The Days month header names a month relative to the household's month and draws how far through it today is (#2335).

const { expect } = require("chai");
const { relativeMonth, monthProgress } = require("../dist/utils/dateUtils");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("relativeMonth (#2335)", function () {
  pinTimezone("Pacific/Kiritimati");

  it("names this month, last month, months ago, next month and months ahead", function () {
    expect(relativeMonth("2026-12", "2026-12")).to.deep.equal({ label: "This month", relation: "current" });
    expect(relativeMonth("2026-11", "2026-12")).to.deep.equal({ label: "Last month", relation: "past" });
    expect(relativeMonth("2026-10", "2026-12")).to.deep.equal({ label: "2 months ago", relation: "past" });
    expect(relativeMonth("2026-01", "2027-01")).to.deep.equal({ label: "12 months ago", relation: "past" });
    expect(relativeMonth("2027-01", "2026-12")).to.deep.equal({ label: "Next month", relation: "future" });
    expect(relativeMonth("2027-03", "2026-12")).to.deep.equal({ label: "In 3 months", relation: "future" });
  });
});

describe("monthProgress (#2335)", function () {
  pinTimezone("Pacific/Kiritimati");

  it("counts today's day of this month", function () {
    expect(monthProgress("2026-12", "2026-12-12")).to.deep.equal({ day: 12, days: 31, relation: "current" });
    expect(monthProgress("2028-02", "2028-02-29")).to.deep.equal({ day: 29, days: 29, relation: "current" });
  });

  it("fills a past month and leaves a future one empty", function () {
    expect(monthProgress("2026-11", "2026-12-12")).to.deep.equal({ day: 30, days: 30, relation: "past" });
    expect(monthProgress("2027-02", "2026-12-12")).to.deep.equal({ day: 0, days: 28, relation: "future" });
  });
});

describe("monthWords and relativeYear (K3 period row, #2374)", function () {
  const { monthWords, relativeYear } = require("../dist/utils/dateUtils");

  it("adds how far through this month today is, and names other months alone", function () {
    expect(monthWords("2026-12", "2026-12-13")).to.deep.equal({ text: "This month · day 13 of 31", relation: "current" });
    expect(monthWords("2026-11", "2026-12-13")).to.deep.equal({ text: "Last month", relation: "past" });
    expect(monthWords("2027-02", "2026-12-13")).to.deep.equal({ text: "In 2 months", relation: "future" });
  });

  it("names this year, last year, years ago, next year and years ahead", function () {
    expect(relativeYear(2026, 2026)).to.deep.equal({ text: "This year", relation: "current" });
    expect(relativeYear(2025, 2026)).to.deep.equal({ text: "Last year", relation: "past" });
    expect(relativeYear(2023, 2026)).to.deep.equal({ text: "3 years ago", relation: "past" });
    expect(relativeYear(2027, 2026)).to.deep.equal({ text: "Next year", relation: "future" });
    expect(relativeYear(2030, 2026)).to.deep.equal({ text: "In 4 years", relation: "future" });
  });
});
