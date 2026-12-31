const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { cleanTestDatabases } = require("../scripts/clean-test-databases");

// Fixture roots live in the OS temp dir, never the repo's data/ or test/data/.
describe("clean-test-databases (#2080)", function () {
  let root;
  let originalLog;

  beforeEach(function () {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "clean-test-dbs-"));
    fs.mkdirSync(path.join(root, "test", "data"), { recursive: true });
    fs.mkdirSync(path.join(root, "data"), { recursive: true });
    originalLog = console.log;
    console.log = () => {};
  });

  afterEach(function () {
    console.log = originalLog;
    fs.rmSync(root, { recursive: true, force: true });
  });

  function touch(dir, names) {
    for (const name of names) fs.writeFileSync(path.join(dir, name), "");
  }

  function listDir(dir) {
    return fs.readdirSync(dir).sort();
  }

  it("removes leftover test-*.sqlite files from test/data", function () {
    touch(path.join(root, "test", "data"), ["test-foo.sqlite", "test_bar.sqlite", "keep.txt"]);

    cleanTestDatabases(root);

    expect(listDir(path.join(root, "test", "data"))).to.deep.equal(["keep.txt"]);
  });

  it("removes crashed Playwright run databases and their WAL/SHM/journal files from data/", function () {
    const dataDir = path.join(root, "data");
    touch(dataDir, [
      "playwright_tests.run-4242.worker-0.sqlite",
      "playwright_tests.run-4242.worker-0.sqlite-wal",
      "playwright_tests.run-4242.worker-0.sqlite-shm",
      "playwright_tests.run-4242.worker-1.sqlite-journal",
    ]);

    cleanTestDatabases(root);

    expect(listDir(dataDir)).to.deep.equal([]);
  });

  it("never removes the owner's database or any other non-run file in data/", function () {
    const dataDir = path.join(root, "data");
    const survivors = [
      "household.sqlite",
      "household.sqlite-wal",
      "transactions.duckdb",
      "playwright_tests.sqlite",
      "playwright_tests.run-4242.worker-0.sqlite.bak",
      "my-playwright_tests.run-4242.worker-0.sqlite",
      "playwright_tests.run-4242.worker-x.sqlite",
      "test-looks-like-test.sqlite",
      "notes.txt",
    ];
    touch(dataDir, survivors);
    touch(dataDir, ["playwright_tests.run-4242.worker-0.sqlite"]);

    cleanTestDatabases(root);

    expect(listDir(dataDir)).to.deep.equal(survivors.slice().sort());
  });

  it("does not remove a directory that happens to match a run-file name", function () {
    const dataDir = path.join(root, "data");
    fs.mkdirSync(path.join(dataDir, "playwright_tests.run-4242.worker-0.sqlite"));

    cleanTestDatabases(root);

    expect(listDir(dataDir)).to.deep.equal(["playwright_tests.run-4242.worker-0.sqlite"]);
  });
});
