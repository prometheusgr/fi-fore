const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { StatementBalanceRepository } = require("../dist/repositories/StatementBalanceRepository");
const { StatementBalanceService } = require("../dist/services/StatementBalanceService");
const { CsvImportService, routeToSelectedAccount } = require("../dist/services/CsvImportService");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const ACCOUNT_MAPPING = {
  date_column: 0,
  date_format: "YYYY-MM-DD",
  description_columns: [1],
  amount_column: 2,
  debit_column: null,
  credit_column: null,
  type_indicator_column: null,
  invert_sign: false,
  category_column: null,
  balance_column: 3,
  skip_header_rows: 1,
};

describe("CsvImportService", function () {
  let dbManager;
  let services;
  let importService;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("csv-import-service"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    importService = new CsvImportService(
      services.csvMappingService,
      services.transactionService,
      services.accountService,
      new StatementBalanceService(new StatementBalanceRepository(dbManager), services.accountRepo),
    );
  });

  after(async function () {
    await dbManager.close();
  });

  async function balancesOf(accountId) {
    return dbManager.allAsync(
      "SELECT statement_date, balance FROM statement_balances WHERE account_id = ?",
      [accountId],
    );
  }

  it("is registered in the service container", function () {
    const container = ServiceContainer.forDatabase(dbManager);
    expect(container.get("csvImportService")).to.be.instanceOf(CsvImportService);
  });

  describe("saveAccountMapping", function () {
    it("creates the account's mapping, then updates it in place", async function () {
      const { accountId } = await services.accountService.createAccount("Save Mapping", "cash");

      await importService.saveAccountMapping(accountId, ACCOUNT_MAPPING);
      await importService.saveAccountMapping(accountId, { ...ACCOUNT_MAPPING, invert_sign: true });

      const mappings = (await services.csvMappingService.getAllMappings()).filter(
        (m) => m.account_id === accountId,
      );
      expect(mappings).to.have.length(1);
      expect(mappings[0].mapping_name).to.equal("Default");
      expect(Boolean(mappings[0].invert_sign)).to.equal(true);
    });
  });

  describe("createOrFindAccount", function () {
    it("finds the account a resubmitted form already created", async function () {
      const first = await importService.createOrFindAccount("Resubmitted", "cash");
      const second = await importService.createOrFindAccount("Resubmitted", "cash");
      expect(second).to.equal(first);
    });
  });

  describe("routeToSelectedAccount", function () {
    it("sends a single-account file to the selected account", function () {
      expect(routeToSelectedAccount(["Visa"], {}, 7)).to.deep.equal({ Visa: 7 });
    });

    it("keeps an existing match and leaves several values alone", function () {
      expect(routeToSelectedAccount(["Visa"], { Visa: 3 }, 7)).to.deep.equal({ Visa: 3 });
      expect(routeToSelectedAccount(["Visa", "Cash"], {}, 7)).to.deep.equal({});
    });
  });

  describe("recordImportedAccounts", function () {
    it("takes each account's balance from its own rows only", async function () {
      const checking = await importService.createOrFindAccount("Split Checking", "cash");
      const visa = await importService.createOrFindAccount("Split Visa", "credit");
      const standardCsv = [
        "date,description,amount,account,category,balance",
        "2025-09-01,Rent,-900.00,Split Checking,,1100.00",
        "2025-09-02,Groceries,-40.00,Split Visa,,-40.00",
        "2025-09-03,Fuel,-30.00,Split Visa,,-70.00",
      ].join("\n");

      await importService.recordImportedAccounts(standardCsv, [checking, visa], "upload");

      expect(await balancesOf(checking)).to.deep.equal([{ statement_date: "2025-09-01", balance: 1100 }]);
      expect(await balancesOf(visa)).to.deep.equal([{ statement_date: "2025-09-03", balance: -70 }]);
    });
  });

  describe("describeInvalidRows", function () {
    it("names each row the import would reject", async function () {
      const standardCsv = [
        "date,description,amount,account,category",
        "2025-02-30,Bad date row,-5.00,Somewhere,",
      ].join("\n");

      const details = await importService.describeInvalidRows(standardCsv);

      expect(details).to.have.length(1);
      expect(details[0]).to.match(/^Row \d+: Bad date row — /);
    });
  });

  describe("previewForAccount (#1720)", function () {
    it("maps the file into the account and previews its rows", async function () {
      const csv = "Date,Description,Amount,Balance\n2025-09-07,Preview lunch 1720,-12.00,488.00\n";
      const mapped = await importService.previewForAccount(csv, { ...ACCOUNT_MAPPING, account_column: null }, {
        id: 42,
        name: "Preview Account 1720",
      });

      expect(mapped.accountIds).to.deep.equal([42]);
      expect(mapped.unmatched).to.deep.equal([]);
      expect(mapped.standardCsv).to.include("Preview Account 1720");
      expect(mapped.preview.transactions).to.have.length(1);
      expect(mapped.preview.transactions[0].description).to.equal("Preview lunch 1720");
    });
  });

  describe("previewAcrossAccounts (#1720)", function () {
    it("routes matched values to their accounts and lists the rest as unmatched", async function () {
      const checking = await importService.createOrFindAccount("Across Checking 1720", "cash");
      const csv = [
        "Date,Description,Amount,Account",
        "2025-09-07,Across rent,-900.00,CHK",
        "2025-09-08,Across fuel,-30.00,Unknown Card 1720",
      ].join("\n");
      const mapped = await importService.previewAcrossAccounts(csv, {
        ...ACCOUNT_MAPPING,
        balance_column: null,
        account_column: 3,
        account_value_matches: { CHK: checking },
      });

      expect(mapped.accountIds).to.deep.equal([checking]);
      expect(mapped.unmatched).to.deep.equal(["Unknown Card 1720"]);
      expect(mapped.standardCsv).to.include("Across Checking 1720");
      expect(mapped.preview.transactions).to.have.length(2);
      expect(mapped.accounts.some((a) => a.id === checking)).to.equal(true);
    });
  });

  describe("unreadable dates (#2454)", function () {
    it("quotes the file's own text and the mapping's format", async function () {
      const csv = "Date,Description,Amount\n13/40/2026,Bad day 2454,-5.00\n";
      const mapped = await importService.previewForAccount(
        csv,
        { ...ACCOUNT_MAPPING, date_format: "MM/DD/YYYY", balance_column: null, account_column: null },
        { id: 43, name: "Dates Account 2454" },
      );

      const issue = mapped.preview.transactions[0].issues.find((i) => i.column === "date");
      expect(issue.value).to.equal("13/40/2026");
      expect(issue.message).to.equal('"13/40/2026" isn\'t a date (expected MM/DD/YYYY)');
      expect(mapped.preview.validation.invalidDates).to.equal(1);
    });
  });
});
