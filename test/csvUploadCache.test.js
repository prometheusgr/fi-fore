const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const csvUploadCache = require("../dist/adapters/csvUploadCache");

describe("csvUploadCache", () => {
  it("does not expose one household's cached CSV to another household", () => {
    const alpha = { householdId: "alpha" };
    const beta = { householdId: "beta" };
    const sessionId = csvUploadCache.setCachedCsv(alpha, "alpha CSV");

    expect(sessionId).to.match(/^csv-[0-9a-f-]{36}$/);
    expect(csvUploadCache.getCachedCsv(alpha, sessionId)).to.equal("alpha CSV");
    expect(csvUploadCache.getCachedCsv(beta, sessionId)).to.be.undefined;

    csvUploadCache.deleteCachedCsv(alpha, sessionId);
    expect(csvUploadCache.getCachedCsv(alpha, sessionId)).to.be.undefined;
  });

  it("remembers how a file arrived, an upload unless it says otherwise (#2397)", () => {
    const req = { householdId: "route" };
    const uploaded = csvUploadCache.setCachedCsv(req, "uploaded");
    const downloaded = csvUploadCache.setCachedCsv(req, "downloaded", "download", "bank-browser");
    const unknown = csvUploadCache.setCachedCsv(req, "mapped", "transformed", null);

    expect(csvUploadCache.getCachedCsvFile(req, uploaded)).to.deep.equal({ content: "uploaded", route: "upload" });
    expect(csvUploadCache.getCachedCsvFile(req, downloaded)).to.deep.equal({ content: "downloaded", route: "bank-browser" });
    expect(csvUploadCache.getCachedCsvFile(req, unknown)).to.deep.equal({ content: "mapped", route: null });
    expect(csvUploadCache.getCachedCsvFile({ householdId: "other" }, downloaded)).to.be.undefined;
  });

  it("keeps the accounts Import adds with the mapped file (#2474)", () => {
    const req = { householdId: "pending" };
    const pending = { accounts: [{ value: "Old Savings", type: "cash" }], mappingId: 7 };
    const key = csvUploadCache.setCachedCsv(req, "mapped", "transformed", null, pending);

    expect(csvUploadCache.getCachedCsvFile(req, key)).to.deep.equal({ content: "mapped", route: null, pending });
  });

  it("is the one cache both import routers use", () => {
    const root = path.join(__dirname, "..");
    for (const file of ["src/adapters/BankImportRouteFactory.ts", "src/routes/firstRun.ts"]) {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      expect(source, file).to.match(/from "\.\.?\/(adapters\/)?csvUploadCache"/);
      expect(source, file).to.not.match(/BankImportRouteFactory\.(get|set|delete)CachedCsv/);
    }
  });
});
