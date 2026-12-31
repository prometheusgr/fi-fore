const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateBackupView } = require("../dist/views/BackupView");

// #1302: Backup & Restore offers Download as Excel, one workbook for a chosen year.

function render(isServerMode) {
  const html = generateBackupView({
    appVersion: "0.1.0",
    schemaVersion: 81,
    dbSizeMB: 1,
    dbPath: "C:/data/transactions.sqlite",
    suggestedFilename: "fi-fore-backup-v0.1.0-schema81-2026-11-27.sqlite",
    isServerMode,
    exportYears: [2024, 2025, 2026, 2027],
    exportYear: 2026,
  });
  return new JSDOM(html).window.document;
}

for (const isServerMode of [false, true]) {
  describe(`Backup view export (#1302), ${isServerMode ? "server" : "desktop"}`, () => {
    it("downloads the workbook with a plain GET form, no script needed", () => {
      const form = render(isServerMode).querySelector('[data-testid="export-form"]');

      expect(form.getAttribute("method")).to.equal("get");
      expect(form.getAttribute("action")).to.equal("/api/export/workbook");
      const button = form.querySelector('button[type="submit"]');
      expect(button.textContent.trim()).to.equal("Download as Excel");
      expect(button.className).to.equal("btn btn-secondary");
    });

    it("picks the year with a labelled select, the current year chosen", () => {
      const document = render(isServerMode);
      const select = document.querySelector('[data-testid="export-year"]');

      expect(select.getAttribute("name")).to.equal("year");
      expect(document.querySelector(`label[for="${select.id}"]`).textContent).to.match(/Year/);
      expect([...select.options].map((option) => option.value)).to.deep.equal(["2027", "2026", "2025", "2024"]);
      expect(select.value).to.equal("2026");
    });

    it("says what the workbook holds and that accounts are named by type", () => {
      const card = render(isServerMode).querySelector('[data-testid="export-card"]');

      expect(card.querySelector("h2").textContent).to.equal("Export");
      expect(card.textContent).to.match(/plan.*months.*every transaction.*readings/i);
      expect(card.textContent).to.contain("Cash account 1");
      expect(card.textContent).to.contain(isServerMode ? "on your fi-fore server" : "on this computer");
    });

    it("keeps one primary action on the page", () => {
      expect(render(isServerMode).querySelectorAll(".btn-primary")).to.have.length(1);
    });
  });
}
