// DatabaseManager prepares each SQL string once per connection instead of on every call (#1714).
const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { STATEMENT_CACHE_SIZE } = require("../dist/database/StatementCache");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DatabaseManager statement cache (#1714)", () => {
  let dbManager;
  let prepares;
  const originalPrepare = BetterSqlite3.prototype.prepare;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("statement-cache"));
    await dbManager.waitUntilReady();
    prepares = [];
    BetterSqlite3.prototype.prepare = function (sql) {
      prepares.push({ connection: this, sql });
      return originalPrepare.call(this, sql);
    };
  });

  afterEach(async () => {
    BetterSqlite3.prototype.prepare = originalPrepare;
    await dbManager.close();
  });

  const preparesOf = (sql) => prepares.filter((entry) => entry.sql === sql);

  it("prepares the same SQL once across allAsync, getAsync and runAsync calls", async () => {
    const insert = "INSERT INTO accounts (name, account_type) VALUES (?, 'cash')";
    const select = "SELECT name FROM accounts WHERE name LIKE ? ORDER BY name";
    await dbManager.runAsync(insert, ["Cache A"]);
    await dbManager.runAsync(insert, ["Cache B"]);
    const first = await dbManager.allAsync(select, ["Cache%"]);
    const second = await dbManager.getAsync(select, ["Cache B"]);
    expect(first.map((row) => row.name)).to.deep.equal(["Cache A", "Cache B"]);
    expect(second.name).to.equal("Cache B");
    expect(preparesOf(insert)).to.have.length(1);
    expect(preparesOf(select)).to.have.length(1);
  });

  it("a cached read sees rows written after it was first prepared", async () => {
    const count = "SELECT COUNT(*) AS n FROM accounts WHERE name = 'Fresh'";
    const before = (await dbManager.getAsync(count)).n;
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Fresh', 'cash')");
    expect((await dbManager.getAsync(count)).n).to.equal(before + 1);
  });

  it("does not reuse a statement from a closed connection after it reopens", async () => {
    const select = "SELECT COUNT(*) AS n FROM accounts";
    await dbManager.getAsync(select);
    await dbManager.close();
    const reopened = await dbManager.getAsync(select);
    expect(reopened.n).to.be.a("number");
    const connections = preparesOf(select).map((entry) => entry.connection);
    expect(connections).to.have.length(2);
    expect(connections[0]).to.not.equal(connections[1]);
  });

  it("stays bounded: the least recently used SQL is evicted past the cap", async () => {
    const sqlFor = (i) => `SELECT ${i} AS n`;
    for (let i = 0; i <= STATEMENT_CACHE_SIZE; i++) await dbManager.getAsync(sqlFor(i));
    await dbManager.getAsync(sqlFor(STATEMENT_CACHE_SIZE));
    await dbManager.getAsync(sqlFor(0));
    expect(preparesOf(sqlFor(STATEMENT_CACHE_SIZE))).to.have.length(1);
    expect(preparesOf(sqlFor(0))).to.have.length(2);
  });
});
