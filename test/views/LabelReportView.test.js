const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderLabelReportPage } = require("../../dist/views/LabelReportView");
const { buildLabelReport } = require("../../dist/services/LabelReportService");

// #1143: the Label report's answer card reads spending against its plan, and a label's income apart.
describe("LabelReportView (#1143)", () => {
  const RANGE = { from: "2026-01-01", to: "2026-03-31" };
  const doc = (report) =>
    new JSDOM(renderLabelReportPage({ labels: [report.label], range: RANGE, selected: report.label, report, rows: [] })).window.document;
  const facts = (d) => [...d.querySelectorAll(".label-report-fact")].map((f) => [...f.querySelectorAll("dt, .label-report-fact-value, .label-report-fact-note")].map((e) => e.textContent).join(" "));
  const rent = { id: 1, date: "2026-02-01", description: "Rent", amount: 2000, category: "Rent", account: "Checking" };
  const repair = { id: 2, date: "2026-02-03", description: "Plumber", amount: -400, category: "Housing", account: "Checking" };
  const rentPlan = { id: 7, category: "Rent", amount: 2000, frequency: "monthly", target_month: "2026-01", title: "Rent" };
  const repairPlan = { id: 8, category: "Housing", amount: -100, frequency: "monthly", target_month: "2026-01", title: "Repairs" };

  it("shows Planned, what is over plan, and the money in with its plan", () => {
    const d = doc(buildLabelReport("Rental", RANGE, [rent, repair], [rentPlan, repairPlan], {}, new Set(["Rent"])));
    expect(d.querySelector(".label-report-reading").textContent).to.equal("Rental: $400.00 spent from Jan 1, 2026 to Mar 31, 2026.");
    expect(facts(d)).to.deep.equal(["Planned $300.00", "Over plan $100.00", "Money in $2,000.00 planned $6,000.00"]);
    expect(d.querySelector('[data-testid="label-report-no-plan"]')).to.equal(null);
    expect(d.querySelector('[data-testid="label-report-plan"]').textContent).to.include("money in");
  });

  it("lets the server's attachment header start each download, so a refused export opens its error page", () => {
    const d = doc(buildLabelReport("Rental", RANGE, [repair], [], {}, new Set()));
    const links = [...d.querySelectorAll("a[href*=\"/export.\"]")];
    expect(links.map((link) => link.dataset.testid)).to.deep.equal(["label-report-export-csv", "label-report-export-xlsx", "label-report-export-pdf"]);
    expect(links.filter((link) => link.hasAttribute("download")).length).to.equal(0);
    expect(d.querySelector('[data-testid="label-report-shown"]')).to.equal(null);
  });

  it("says no plan item falls in the range only when none does", () => {
    const d = doc(buildLabelReport("Rental", RANGE, [repair], [], {}, new Set(["Rent"])));
    expect(facts(d)).to.deep.equal([]);
    expect(d.querySelector('[data-testid="label-report-no-plan"]')).to.not.equal(null);
  });
});
