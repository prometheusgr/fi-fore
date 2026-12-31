const { expect } = require("chai");
const { renderBankIcon, bankIconFor, BANK_ICONS } = require("../../dist/views/components/BankIcon");

describe("BankIcon", () => {
  describe("bankIconFor", () => {
    it("returns a known icon for a recognized bank name", () => {
      const icon = bankIconFor("Chase");
      expect(icon).to.have.property("type", "brand");
      expect(icon).to.have.property("svg").that.is.a("string").and.not.empty;
    });

    it("matches case-insensitively", () => {
      expect(bankIconFor("chase")).to.deep.equal(bankIconFor("Chase"));
      expect(bankIconFor("CHASE")).to.deep.equal(bankIconFor("Chase"));
    });

    it("matches with extra whitespace trimmed", () => {
      expect(bankIconFor("  Chase  ")).to.deep.equal(bankIconFor("Chase"));
    });

    it("matches partial names containing the key", () => {
      const icon = bankIconFor("Chase Bank");
      expect(icon).to.have.property("type", "brand");
    });

    it("returns a letter avatar for an unknown bank", () => {
      const icon = bankIconFor("My Local Credit Union");
      expect(icon).to.have.property("type", "letter");
      expect(icon).to.have.property("letter", "M");
      expect(icon).to.have.property("color").that.is.a("string");
    });

    it("returns null for null or empty bank name", () => {
      expect(bankIconFor(null)).to.be.null;
      expect(bankIconFor("")).to.be.null;
      expect(bankIconFor("  ")).to.be.null;
    });

    it("generates consistent colors for the same bank name", () => {
      const a = bankIconFor("My Local Credit Union");
      const b = bankIconFor("My Local Credit Union");
      expect(a.color).to.equal(b.color);
    });

    it("recognizes all curated banks", () => {
      const names = [
        "Chase", "Bank of America", "Wells Fargo", "Citi", "Capital One",
        "US Bank", "PNC", "Truist", "TD Bank", "Ally",
        "Charles Schwab", "Fidelity", "Vanguard", "USAA", "Discover",
        "American Express", "Navy Federal", "Marcus", "SoFi", "Betterment",
      ];
      for (const name of names) {
        const icon = bankIconFor(name);
        expect(icon, `${name} should be recognized`).to.have.property("type", "brand");
      }
    });
  });

  describe("renderBankIcon", () => {
    it("renders an SVG for a known bank", () => {
      const html = renderBankIcon("Chase");
      expect(html).to.include("<svg");
      expect(html).to.include('class="bank-icon"');
      expect(html).to.include('aria-hidden="true"');
    });

    it("renders a letter avatar for an unknown bank", () => {
      const html = renderBankIcon("Podunk Savings");
      expect(html).to.include('class="bank-icon bank-icon-letter"');
      expect(html).to.include(">P<");
    });

    it("returns empty string for null bank name", () => {
      expect(renderBankIcon(null)).to.equal("");
      expect(renderBankIcon("")).to.equal("");
    });

    it("sets width and height to 20", () => {
      const html = renderBankIcon("Chase");
      expect(html).to.include('width="20"');
      expect(html).to.include('height="20"');
    });

    it("renders brand icons with the bank's fill color", () => {
      const html = renderBankIcon("Chase");
      expect(html).to.match(/fill="[^"]+"/);
    });
  });

  describe("BANK_ICONS", () => {
    it("exports a non-empty map of curated icons", () => {
      expect(BANK_ICONS).to.be.an.instanceOf(Map);
      expect(BANK_ICONS.size).to.be.at.least(20);
    });

    it("every entry has svg and color", () => {
      for (const [name, entry] of BANK_ICONS) {
        expect(entry, name).to.have.property("svg").that.is.a("string").and.not.empty;
        expect(entry, name).to.have.property("color").that.is.a("string").and.not.empty;
      }
    });
  });
});
