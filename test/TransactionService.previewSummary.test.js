const { expect } = require("chai");
const { createTestService } = require("./helpers/testDatabase");

describe("TransactionService.previewImport summary (#364)", () => {
  let service;
  let cleanup;

  before(async () => {
    ({ service, cleanup } = createTestService("preview-summary"));
    await service.importTransactions(
      "Date,Account,Description,Amount,Category\n" +
        "2025-01-01,Checking,Coffee,-5.00,Cafes",
    );
  });

  after(async () => {
    await cleanup();
  });

  it("summarizes new, duplicate and invalid rows, receiving accounts, and categories to create", async () => {
    const preview = await service.previewImport(
      [
        "Date,Account,Description,Amount,Category",
        "2025-01-01,Checking,Coffee,-5.00,Cafes",
        "2025-01-02,Checking,Latte,-4.00,Cafes",
        "2025-01-03,Savings,Board game,-30.00,Board Games",
        "2025-01-04,Savings,Paint,-12.00,Board Games",
        "not-a-date,Savings,Broken,-1.00,Broken",
      ].join("\n"),
    );

    expect(preview.summary).to.deep.equal({
      newCount: 3,
      duplicateCount: 1,
      invalidCount: 1,
      assignCount: 0,
      needsCategoryCount: 0,
      historyCount: 0,
      accounts: ["Checking", "Savings"],
      newCategories: ["Board Games"],
    });
  });

  it("returns an empty summary when the CSV has no rows", async () => {
    const preview = await service.previewImport("");

    expect(preview.summary).to.deep.equal({
      newCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      assignCount: 0,
      needsCategoryCount: 0,
      historyCount: 0,
      accounts: [],
      newCategories: [],
    });
  });

  it("leaves Uncategorized out of the categories to create (#2454)", async () => {
    const preview = await service.previewImport(
      [
        "Date,Account,Description,Amount,Category",
        "2025-03-01,Checking,Mystery one,-3.00,",
        "2025-03-02,Checking,Mystery two,-4.00,Uncategorized",
      ].join("\n"),
    );

    expect(preview.summary.newCategories).to.deep.equal([]);
  });
});
