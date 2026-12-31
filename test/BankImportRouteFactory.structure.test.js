const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const source = fs.readFileSync(
  path.join(__dirname, "..", "src/adapters/BankImportRouteFactory.ts"),
  "utf8",
);

describe("BankImportRouteFactory structure (#1645)", () => {
  it("has no RouteHandlers/createHandlers indirection", () => {
    expect(source).to.not.match(/interface RouteHandlers|createHandlers\(/);
  });

  it("drops the legacy prefix from its handlers", () => {
    expect(source).to.not.match(/\blegacy[A-Z]\w*\(/);
  });

  it("leaves folder planning, statement balances and mapping saves to CsvImportService", () => {
    for (const rule of [
      "updateStatementBalances(",
      "rejectedRowNumbers(",
      "createOrFindAccount(",
      "saveMapping(",
      "createOrUpdateStatementBalance(",
    ]) {
      expect(source, rule).to.not.include(`private static async ${rule}`);
      expect(source, rule).to.not.include(`private static ${rule}`);
    }
    expect(source).to.not.match(/mappingService\.saveMapping\(|createOrUpdateStatementBalance\(/);
  });

  it("leaves folder reads, archiving and previews to services (#1720)", () => {
    expect(source).to.not.match(/fs\.(readdirSync|renameSync|mkdirSync|existsSync|statSync)\(/);
    expect(source).to.not.match(/\.previewImport\(|\.resolveAccountValues\(|(?<!this)\.applyMapping\(/);
  });

  it("builds no folder or preview markup of its own (#1720)", () => {
    for (const helper of ["folderScanRow(", "folderImportSummary(", "archiveFolderFile("]) {
      expect(source, helper).to.not.include(helper);
    }
    expect(source).to.not.match(/<table|<tr|style=/);
  });
});
