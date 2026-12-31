const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  createTestServices,
  getTestDatabasePath,
} = require("./helpers/testDatabase");

describe("TransactionService.importNormalizedTransactions", () => {
  let dbManager;
  let transactionService;
  const accountName = "Linked Checking";

  before(async () => {
    const dbPath = getTestDatabasePath("import-normalized-transactions");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();

    const services = createTestServices(dbManager);
    transactionService = services.transactionService;

    await services.accountService.createAccount(accountName, "cash");
  });

  after(async () => {
    await dbManager.close();
  });

  function makeNormalizedTransaction(overrides = {}) {
    return {
      externalId: "txn_1",
      bookedAt: "2026-09-01",
      description: "COFFEE SHOP",
      amount: -4.5,
      category: "Dining",
      ...overrides,
    };
  }

  it("imports normalized transactions into the account's transaction list", async () => {
    const result = await transactionService.importNormalizedTransactions(
      accountName,
      [makeNormalizedTransaction()],
    );

    expect(result.success).to.be.true;
    expect(result.count).to.equal(1);

    const { transactions } = await transactionService.getAllTransactions({
      filters: { account: accountName },
    });
    expect(transactions.some((t) => t.description === "COFFEE SHOP")).to.be.true;
  });

  it("does not create a duplicate row when the same normalized transaction is pulled twice", async () => {
    const txn = makeNormalizedTransaction({
      externalId: "txn_2",
      description: "GROCERY STORE",
      amount: -25,
      bookedAt: "2026-09-02",
    });

    const first = await transactionService.importNormalizedTransactions(accountName, [txn]);
    expect(first.count).to.equal(1);

    const second = await transactionService.importNormalizedTransactions(accountName, [txn]);
    expect(second.count).to.equal(0);
    expect(second.duplicatesFound).to.equal(1);

    const { transactions } = await transactionService.getAllTransactions({
      filters: { account: accountName },
    });
    const matches = transactions.filter((t) => t.description === "GROCERY STORE");
    expect(matches.length).to.equal(1);
  });

  it("returns a failure result rather than throwing when given no transactions", async () => {
    const result = await transactionService.importNormalizedTransactions(accountName, []);
    expect(result.success).to.be.false;
  });

  async function rowsFor(description) {
    const { transactions } = await transactionService.getAllTransactions({
      filters: { account: accountName, description },
    });
    return transactions.filter((t) => t.description === description);
  }

  it("keeps two identical same-day transactions that have different external ids", async () => {
    const coffee = { bookedAt: "2026-09-10", description: "TWIN COFFEE", amount: -3 };
    const result = await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ ...coffee, externalId: "twin-a" }),
      makeNormalizedTransaction({ ...coffee, externalId: "twin-b" }),
    ]);

    expect(result.count).to.equal(2);
    expect(await rowsFor("TWIN COFFEE")).to.have.length(2);
  });

  it("dedups by external id even when the row's other fields changed (pending to posted)", async () => {
    await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ externalId: "moving", bookedAt: "2026-09-11", description: "HOTEL HOLD", amount: -100 }),
    ]);
    const second = await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ externalId: "moving", bookedAt: "2026-09-12", description: "HOTEL", amount: -98.5 }),
    ]);

    expect(second.success).to.be.true;
    expect(second.count).to.equal(0);
    expect(second.duplicatesFound).to.equal(1);
    expect(await rowsFor("HOTEL")).to.have.length(0);
    expect(await rowsFor("HOTEL HOLD")).to.have.length(1);
  });

  it("does not match an id-bearing row against a CSV row with the same fields", async () => {
    await transactionService.importTransactions(
      `Date,Account,Description,Amount,Category\n2026-09-13,${accountName},CSV TWIN,-7,Dining`,
    );
    const result = await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ externalId: "after-csv", bookedAt: "2026-09-13", description: "CSV TWIN", amount: -7 }),
    ]);

    expect(result.count).to.equal(1);
  });

  it("falls back to the date, description and amount match when a row has no external id", async () => {
    const row = makeNormalizedTransaction({ externalId: undefined, bookedAt: "2026-09-14", description: "NO ID", amount: -2 });
    await transactionService.importNormalizedTransactions(accountName, [row]);
    const second = await transactionService.importNormalizedTransactions(accountName, [row]);

    expect(second.count).to.equal(0);
    expect(second.duplicatesFound).to.equal(1);
  });

  it("stores the external id on the transaction", async () => {
    await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ externalId: "stored-id", bookedAt: "2026-09-15", description: "STORED ID" }),
    ]);
    const row = await dbManager.getAsync("SELECT external_id FROM transactions WHERE description = 'STORED ID'");
    expect(row.external_id).to.equal("stored-id");
  });

  it("skips rows that fail CSV import's validation and counts them as invalid", async () => {
    const result = await transactionService.importNormalizedTransactions(accountName, [
      makeNormalizedTransaction({ externalId: "bad-date", bookedAt: "2026-02-30", description: "BAD DATE" }),
      makeNormalizedTransaction({ externalId: "bad-format", bookedAt: "09/16/2026", description: "BAD FORMAT" }),
      makeNormalizedTransaction({ externalId: "nan", bookedAt: "2026-09-16", description: "NAN AMOUNT", amount: NaN }),
      makeNormalizedTransaction({ externalId: "inf", bookedAt: "2026-09-16", description: "INF AMOUNT", amount: Infinity }),
      makeNormalizedTransaction({ externalId: "good", bookedAt: "2026-09-16", description: "GOOD ROW" }),
    ]);

    expect(result.success).to.be.true;
    expect(result.count).to.equal(1);
    expect(result.invalidRecords).to.equal(4);
    for (const description of ["BAD DATE", "BAD FORMAT", "NAN AMOUNT", "INF AMOUNT"]) {
      expect(await rowsFor(description)).to.have.length(0);
    }
  });

  it("can't double-insert one external id when another import lands between lookup and insert", async () => {
    const row = makeNormalizedTransaction({ externalId: "race", bookedAt: "2026-09-17", description: "RACE" });
    await transactionService.importNormalizedTransactions(accountName, [row]);

    // The racing import looked before the first one inserted, so it saw no stored id.
    const repository = transactionService.repository;
    const lookup = repository.findStoredExternalIds;
    repository.findStoredExternalIds = async () => new Set();
    try {
      const raced = await transactionService.importNormalizedTransactions(accountName, [row]);
      expect(raced.success).to.be.true;
      expect(raced.count).to.equal(0);
      expect(raced.duplicatesFound).to.equal(1);
    } finally {
      repository.findStoredExternalIds = lookup;
    }
    expect(await rowsFor("RACE")).to.have.length(1);
  });

  it("uses 'Uncategorized' when a normalized transaction has no category", async () => {
    const txn = makeNormalizedTransaction({
      externalId: "txn_3",
      description: "UNKNOWN MERCHANT",
      bookedAt: "2026-09-03",
      category: undefined,
    });

    await transactionService.importNormalizedTransactions(accountName, [txn]);

    const { transactions } = await transactionService.getAllTransactions({
      filters: { account: accountName },
    });
    const match = transactions.find((t) => t.description === "UNKNOWN MERCHANT");
    expect(match).to.exist;
    expect(match.category).to.equal("Uncategorized");
  });
});
