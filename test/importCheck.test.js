const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// Rewards Card's layout: Transaction Date (MM/DD/YYYY), Description, Amount.
const CARD_MAPPING = {
  date_column: 0,
  date_format: "MM/DD/YYYY",
  description_columns: [1],
  amount_column: 2,
  debit_column: null,
  credit_column: null,
  type_indicator_column: null,
  invert_sign: false,
  category_column: null,
  balance_column: null,
  skip_header_rows: 1,
};

const CARD_FILE = [
  "Transaction Date,Description,Amount",
  "12/14/2026,FUEL STOP 221,-39.85",
  "12/13/2026,CINEMA 8 ONLINE,-31.00",
].join("\n");

const OTHER_BANK_FILE = [
  "Posted,Memo,Debit,Credit",
  "2026-12-14,COFFEE,4.50,",
].join("\n");

describe("Import check: what the steps answer themselves (#2473)", function () {
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-check"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  after(async function () {
    await dbManager.close();
  });

  async function accountWithMapping(name, type = "credit") {
    const { accountId } = await container.get("accountService").createAccount(name, type);
    await container.get("csvMappingService").saveMapping({ account_id: accountId, mapping_name: "Default", ...CARD_MAPPING });
    return accountId;
  }

  describe("previewImport", function () {
    it("files a rule's hit under the rule's category and counts the new rows still needing one", async function () {
      const categories = container.get("categoryService");
      const created = await categories.createCategory("Road Fuel");
      await container.get("categoryRuleService").addRule("FUEL STOP", created.categoryId);

      const preview = await container.get("transactionService").previewImport(
        [
          "Date,Description,Amount,Account,Category",
          "2026-12-14,FUEL STOP 221,-39.85,Rewards Card,",
          "2026-12-13,CINEMA 8 ONLINE,-31.00,Rewards Card,",
          "2026-12-12,LAKESIDE PHARMACY,-24.18,Rewards Card,Uncategorized",
        ].join("\n"),
      );

      const fuel = preview.transactions.find((t) => t.description === "FUEL STOP 221");
      expect(fuel.category).to.equal("Road Fuel");
      expect(fuel.category_source).to.equal("rule");
      expect(preview.summary.needsCategoryCount).to.equal(2);
    });
  });

  describe("CsvImportService.recognizeAccount", function () {
    it("names the one account whose saved columns fit the file", async function () {
      const cardId = await accountWithMapping("Rewards Card");
      const service = container.get("csvImportService");
      expect(await service.recognizeAccount(CARD_FILE)).to.equal(cardId);
    });

    it("names no account when no saved columns fit the file", async function () {
      expect(await container.get("csvImportService").recognizeAccount(OTHER_BANK_FILE)).to.equal(undefined);
    });

    it("names no account when two accounts' saved columns fit it, so the Accounts step asks", async function () {
      await accountWithMapping("Second Card");
      expect(await container.get("csvImportService").recognizeAccount(CARD_FILE)).to.equal(undefined);
    });
  });
});
