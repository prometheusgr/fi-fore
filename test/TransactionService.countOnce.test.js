// The Transactions list reads its total from the statistics query instead of counting the rows twice (#1713).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("TransactionService.getAllTransactions counts the filtered rows once (#1713)", () => {
  let dbManager;
  let service;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("transactions-count-once"));
    await dbManager.waitUntilReady();
    service = createTestServices(dbManager).transactionService;
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash'), ('Visa', 'credit')");
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2026-09-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 2500, 'Salary'),
        ('2026-09-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa')) ORDER BY name = 'Visa' DESC, id LIMIT 1), 'Vons', -41.2, 'Groceries'),
        ('2026-10-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('checking ')) ORDER BY name = 'checking ' DESC, id LIMIT 1), 'Rent', -1800, 'Rent'),
        ('2026-10-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa')) ORDER BY name = 'Visa' DESC, id LIMIT 1), 'Vons', -63.5, 'Groceries'),
        ('2026-10-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Unknown Bank')) ORDER BY name = 'Unknown Bank' DESC, id LIMIT 1), 'Coffee', -4.5, 'Dining')`,
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const filterCombos = {
    "no filter": {},
    "date range": { dateFrom: "2026-10-01", dateTo: "2026-10-31" },
    category: { category: "Groceries" },
    "account type": { accountType: "cash" },
    "description and amount": { description: "vons", amountMax: -50 },
    "nothing matches": { description: "no such merchant" },
  };

  for (const [name, filters] of Object.entries(filterCombos)) {
    it(`total equals statistics.total and the count query is skipped: ${name}`, async () => {
      const repository = service.repository;
      const original = repository.getTransactionCount;
      let countCalls = 0;
      repository.getTransactionCount = (...args) => {
        countCalls += 1;
        return original.apply(repository, args);
      };
      try {
        const result = await service.getAllTransactions({ limit: 2, filters });
        expect(result.total).to.equal(result.statistics.total);
        expect(result.total).to.equal(await original.call(repository, filters));
        expect(result.pages).to.equal(Math.ceil(result.total / 2));
        expect(countCalls).to.equal(0);
      } finally {
        repository.getTransactionCount = original;
      }
    });
  }
});
