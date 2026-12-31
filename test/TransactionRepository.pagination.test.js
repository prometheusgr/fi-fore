const { expect } = require("chai");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Transactions pagination breaks same-date ties by id (#899)", () => {
  let dbManager;
  let repository;
  let ids;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("transactions-pagination-tiebreak"));
    await dbManager.waitUntilReady();
    repository = new TransactionRepository(dbManager);
    await dbManager.runAsync("DELETE FROM transactions");
    for (const description of ["a", "b", "c", "d", "e"]) {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -10, 'Groceries')`,
        [description],
      );
    }
    const rows = await dbManager.allAsync("SELECT id FROM transactions ORDER BY id");
    ids = rows.map((row) => row.id);
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function allPages(sortOrder, filters) {
    const pages = await Promise.all(
      [0, 1, 2].map((page) => repository.getAllTransactions({ limit: 2, offset: page * 2, sortBy: "date", sortOrder, filters })),
    );
    return pages.flat().map((row) => row.id);
  }

  const listings = { unfiltered: {}, "category-filtered": { categoryLeaf: ["Groceries"] } };

  for (const [listing, filters] of Object.entries(listings)) {
    it(`pages a DESC ${listing} tie group newest id first, disjoint and complete`, async () => {
      expect(await allPages("DESC", filters)).to.deep.equal([...ids].reverse());
    });

    it(`pages an ASC ${listing} tie group oldest id first, disjoint and complete`, async () => {
      expect(await allPages("ASC", filters)).to.deep.equal(ids);
    });
  }
});
