const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { pinTimezone } = require("./helpers/pinTimezone");

const PUBLIC = path.join(__dirname, "..", "public");

function loadLocalDate() {
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { runScripts: "dangerously" });
  const script = dom.window.document.createElement("script");
  script.textContent = fs.readFileSync(path.join(PUBLIC, "local-date.js"), "utf8");
  dom.window.document.body.appendChild(script);
  return dom.window.LocalDate;
}

describe("LocalDate month helpers (#1642)", () => {
  pinTimezone("America/Los_Angeles");
  const LocalDate = loadLocalDate();

  it("adds and subtracts months across year ends", () => {
    expect(LocalDate.addMonths("2026-01", -1)).to.equal("2025-12");
    expect(LocalDate.addMonths("2025-12", 1)).to.equal("2026-01");
    expect(LocalDate.addMonths("2026-03", 0)).to.equal("2026-03");
    expect(LocalDate.addMonths("2026-11", 14)).to.equal("2028-01");
  });

  it("reads the current month in the browser's zone", () => {
    expect(LocalDate.currentMonth(new Date(2026, 0, 31, 23, 30))).to.equal("2026-01");
    expect(LocalDate.currentMonth()).to.match(/^\d{4}-\d{2}$/);
  });

  it("labels a month short or long", () => {
    expect(LocalDate.monthLabel("2025-11")).to.equal("Nov 2025");
    expect(LocalDate.monthLabel("2025-11", "short")).to.equal("Nov 2025");
    expect(LocalDate.monthLabel("2025-11", "long")).to.equal("November 2025");
  });
});

describe("browser month and fetch helpers have one copy (#1642)", () => {
  const sources = fs
    .readdirSync(PUBLIC)
    .filter((name) => name.endsWith(".js") && !["chart.js", "htmx.min.js"].includes(name))
    .map((name) => ({ name, text: fs.readFileSync(path.join(PUBLIC, name), "utf8") }));

  const copies = (pattern, home) =>
    sources.filter(({ name, text }) => name !== home && pattern.test(text)).map(({ name }) => name);

  it("defines fetchJson only in fetch-json.js", () => {
    expect(copies(/function fetchJson\s*\(/, "fetch-json.js")).to.deep.equal([]);
  });

  it("defines month arithmetic and labels only in local-date.js", () => {
    expect(
      copies(/function (offsetMonth|nextMonthOf|formatMonthLabel|longMonthLabel|monthLabel)\s*\(/, "local-date.js"),
    ).to.deep.equal([]);
  });
});

describe("LocalDate.ageText (J1.5, #2393)", () => {
  pinTimezone("America/Los_Angeles");
  const LocalDate = loadLocalDate();
  const now = new Date(2026, 11, 14, 9, 0);

  it("counts whole local days: today, yesterday, then N days ago", () => {
    expect(LocalDate.ageText(new Date(2026, 11, 14, 0, 5), now)).to.equal("today");
    expect(LocalDate.ageText(new Date(2026, 11, 13, 23, 55), now)).to.equal("yesterday");
    expect(LocalDate.ageText(new Date(2026, 11, 7, 12, 0), now)).to.equal("7 days ago");
  });
});
