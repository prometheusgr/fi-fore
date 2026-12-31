const { expect } = require("chai");
const sinon = require("sinon");
const folderImportCache = require("../dist/adapters/folderImportCache");

describe("folderImportCache (#2476)", () => {
  let clock;

  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
  });

  afterEach(() => {
    clock.restore();
  });

  it("keeps a folder to the household that scanned it", () => {
    const alpha = { householdId: "folder-alpha" };
    const folder = { folderPath: "/alpha", files: [] };
    const key = folderImportCache.setCachedFolder(alpha, folder);

    expect(folderImportCache.getCachedFolder(alpha, key)).to.equal(folder);
    expect(folderImportCache.getCachedFolder({ householdId: "folder-beta" }, key)).to.be.undefined;
  });

  it("keeps a folder open while its files are being answered, and closes it after a long pause", () => {
    const req = { householdId: "folder-walk" };
    const key = folderImportCache.setCachedFolder(req, { folderPath: "/walk", files: [] });

    clock.tick(20 * 60 * 1000);
    expect(folderImportCache.getCachedFolder(req, key)).to.not.be.undefined;
    clock.tick(20 * 60 * 1000);
    expect(folderImportCache.getCachedFolder(req, key)).to.not.be.undefined;
    clock.tick(31 * 60 * 1000);
    expect(folderImportCache.getCachedFolder(req, key)).to.be.undefined;
  });
});
