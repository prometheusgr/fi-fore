const fs = require("fs");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("DatabaseManager opens when its directory vanished after construction (#2586)", () => {
  let scratch;
  let previousTestDbPath;

  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-2586-"));
    previousTestDbPath = process.env.TEST_DB_PATH;
  });

  afterEach(async () => {
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  it("recreates the directory right before opening the file", async () => {
    const dir = path.join(scratch, "sandbox");
    process.env.TEST_DB_PATH = path.join(dir, "vanish.sqlite");
    const manager = DatabaseManager.getInstance();
    fs.rmSync(dir, { recursive: true, force: true });

    await manager.waitUntilReady();

    expect(fs.existsSync(process.env.TEST_DB_PATH)).to.equal(true);
  });
});
