const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DatabaseManager.executeTransaction nesting (#2640)", () => {
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("nested-transaction"));
    await dbManager.waitUntilReady();
  });

  after(async () => {
    await dbManager.close();
  });

  const count = async () => (await dbManager.allAsync("SELECT COUNT(*) AS n FROM categories WHERE name LIKE 'nested-%'"))[0].n;

  it("lets an inner transaction join the outer one and rolls both back together", async () => {
    let error;
    try {
      await dbManager.executeTransaction(async () => {
        await dbManager.executeTransaction(() => dbManager.runAsync("INSERT INTO categories (name) VALUES ('nested-a')"));
        throw new Error("outer fails");
      });
    } catch (e) {
      error = e;
    }

    expect(error.message).to.equal("outer fails");
    expect(await count()).to.equal(0);
  });

  it("commits inner and outer writes together", async () => {
    await dbManager.executeTransaction(async () => {
      await dbManager.executeTransaction(() => dbManager.runAsync("INSERT INTO categories (name) VALUES ('nested-b')"));
    });

    expect(await count()).to.equal(1);
  });
});
