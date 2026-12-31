const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const csvUtils = require("../dist/utils/csvUtils.js");

const repoRoot = path.join(__dirname, "..");

describe("csvUtils", () => {
  describe("single source", () => {
    it("has no second copy under src/routes", () => {
      expect(fs.existsSync(path.join(repoRoot, "src/routes/csvUtils.ts"))).to
        .be.false;
    });

    for (const importer of [
      "src/services/CsvMappingService.ts",
      "src/services/CsvImportService.ts",
    ]) {
      it(`${importer} imports the utils copy`, () => {
        const source = fs.readFileSync(path.join(repoRoot, importer), "utf8");
        expect(source).to.match(/from "\.\.\/utils\/csvUtils"/);
      });
    }
  });

  describe("parseCsvLine", () => {
    it("parses simple comma separated values", () => {
      expect(csvUtils.parseCsvLine("a,b,c")).to.deep.equal(["a", "b", "c"]);
    });

    it("parses quoted values with commas", () => {
      expect(csvUtils.parseCsvLine('one,"two, too",three')).to.deep.equal([
        "one",
        "two, too",
        "three",
      ]);
      expect(csvUtils.parseCsvLine('"last, first",100,USD')).to.deep.equal([
        "last, first",
        "100",
        "USD",
      ]);
    });

    it("unescapes doubled quotes inside a quoted field", () => {
      expect(csvUtils.parseCsvLine('a,"he said ""hello""",c')).to.deep.equal([
        "a",
        'he said "hello"',
        "c",
      ]);
      expect(csvUtils.parseCsvLine('"He said ""Hi""",note')).to.deep.equal([
        'He said "Hi"',
        "note",
      ]);
    });
  });

  describe("escapeCsvField", () => {
    it("returns unquoted value when safe", () => {
      expect(csvUtils.escapeCsvField("simple")).to.equal("simple");
    });

    it("quotes a value with a comma", () => {
      expect(csvUtils.escapeCsvField("a, b")).to.equal('"a, b"');
    });

    it("quotes and doubles internal quotes", () => {
      expect(csvUtils.escapeCsvField('she said "hi"')).to.equal(
        '"she said ""hi"""',
      );
      expect(csvUtils.escapeCsvField('he"she')).to.equal('"he""she"');
    });

    it("quotes a value with a newline", () => {
      expect(csvUtils.escapeCsvField("line1\nline2")).to.equal(
        '"line1\nline2"',
      );
    });
  });

  describe("buildLineFromHeader", () => {
    it("places values in header order", () => {
      const line = csvUtils.buildLineFromHeader(
        "Account,Date,Memo,Amount,Category",
        {
          date: "2025-01-01",
          account: "Checking",
          description: "Lunch",
          amount: "12.34",
          category: "Food",
        },
      );
      expect(csvUtils.parseCsvLine(line)).to.deep.equal([
        "Checking",
        "2025-01-01",
        "Lunch",
        "12.34",
        "Food",
      ]);
    });

    it("maps description to a Memo or Description header", () => {
      const line = csvUtils.buildLineFromHeader("date,memo,amount,account", {
        date: "2024-10-27",
        description: "Using memo",
        amount: "12.34",
        account: "Savings",
      });
      expect(csvUtils.parseCsvLine(line)).to.deep.equal([
        "2024-10-27",
        "Using memo",
        "12.34",
        "Savings",
      ]);
    });

    it("leaves out headers it has no value for", () => {
      const line = csvUtils.buildLineFromHeader("date,amount", {
        date: "2024-01-01",
        amount: "5.00",
      });
      expect(csvUtils.parseCsvLine(line)).to.deep.equal([
        "2024-01-01",
        "5.00",
      ]);
    });
  });

  describe("buildDefaultLine", () => {
    it("builds the default five-column line", () => {
      const line = csvUtils.buildDefaultLine({
        date: "2025-02-02",
        description: "Dinner",
        amount: "20.00",
        account: "Card",
        category: "Food",
      });
      expect(csvUtils.parseCsvLine(line)).to.deep.equal([
        "2025-02-02",
        "Dinner",
        "20.00",
        "Card",
        "Food",
      ]);
    });

    it("fills missing values with empty strings", () => {
      const line = csvUtils.buildDefaultLine({ date: "2024-10-27" });
      expect(csvUtils.parseCsvLine(line)).to.deep.equal([
        "2024-10-27",
        "",
        "",
        "",
        "",
      ]);
    });
  });
});
