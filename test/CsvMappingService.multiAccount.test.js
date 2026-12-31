const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { CsvMappingService } = require("../dist/services/CsvMappingService");
const {
  CsvColumnMappingRepository,
} = require("../dist/repositories/CsvColumnMappingRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const MULTI_ACCOUNT_CSV = [
  "Date,Account,Description,Category,Tags,Amount",
  '2025-10-13,"Everyday Checking - Ending in 1111","Withdrawal To Savings","Transfers",,-500',
  '2025-10-11,"Dining Rewards Card - Ending in 3333","Tas","Restaurants",,-43.68',
  '2025-10-10,"Dining Rewards Card - Ending in 3333","Temu","Shopping",,-12.00',
].join("\n");

const MULTI_ACCOUNT_MAPPING = {
  date_column: 0,
  date_format: "YYYY-MM-DD",
  description_columns: [2],
  amount_column: 5,
  debit_column: null,
  credit_column: null,
  type_indicator_column: null,
  invert_sign: false,
  category_column: 3,
  balance_column: null,
  skip_header_rows: 1,
  account_column: 1,
};

describe("CsvMappingService multi-account (#271)", () => {
  describe("detection and mapping", () => {
    const service = new CsvMappingService(null);

    it("detects an Account column as role account, not description", () => {
      const result = service.detectMapping(MULTI_ACCOUNT_CSV);
      const roleOf = (i) => result.columns.find((c) => c.index === i).role;

      expect(roleOf(1)).to.equal("account");
      expect(
        result.columns.filter((c) => c.role === "description").map((c) => c.index),
      ).to.deep.equal([2]);
    });

    it("routes each row to the account its value resolves to", () => {
      const names = new Map([
        ["Everyday Checking - Ending in 1111", "Checking"],
        ["Dining Rewards Card - Ending in 3333", "Dining Card"],
      ]);

      const out = service.applyMapping(MULTI_ACCOUNT_CSV, MULTI_ACCOUNT_MAPPING, "", names);
      const rows = out.split("\n").slice(1);

      expect(rows).to.deep.equal([
        "2025-10-13,Withdrawal To Savings,-500,Checking,Transfers",
        "2025-10-11,Tas,-43.68,Dining Card,Restaurants",
        "2025-10-10,Temu,-12,Dining Card,Shopping",
      ]);
    });

    it("does not treat Account Number or Account Type columns as the account column", () => {
      const csv = [
        "Date,Account Number,Account Type,Description,Amount",
        "2025-10-13,****1234,Checking,Coffee,-4.50",
        "2025-10-14,****1234,Checking,Salary,2500",
      ].join("\n");
      const result = service.detectMapping(csv);
      expect(result.columns.filter((c) => c.role === "account")).to.deep.equal([]);
    });

    it("lists blank account cells as a value, and ignores rows without a valid date", () => {
      const csv = [
        MULTI_ACCOUNT_CSV,
        '2025-10-09,,"Pending","Shopping",,-1.00',
        'Totals,"Summary",,,,-555.68',
      ].join("\n");
      expect(service.extractAccountValues(csv, MULTI_ACCOUNT_MAPPING)).to.deep.equal([
        "Everyday Checking - Ending in 1111",
        "Dining Rewards Card - Ending in 3333",
        "",
      ]);
    });

    it("lists the distinct account values in the file", () => {
      expect(
        service.extractAccountValues(MULTI_ACCOUNT_CSV, MULTI_ACCOUNT_MAPPING),
      ).to.deep.equal(["Everyday Checking - Ending in 1111", "Dining Rewards Card - Ending in 3333"]);
    });

    it("resolves values by saved match, then by exact account name; the rest are unmatched", () => {
      const accounts = [
        { id: 7, name: "Dining Card" },
        { id: 8, name: "Household Savings" },
      ];
      const result = service.resolveAccountValues(
        ["Dining Rewards Card - Ending in 3333", "household savings", "Cashback Card - Ending in 4444", "Gone"],
        { "Dining Rewards Card - Ending in 3333": 7, Gone: 99 },
        accounts,
      );

      expect([...result.names]).to.deep.equal([
        ["Dining Rewards Card - Ending in 3333", "Dining Card"],
        ["household savings", "Household Savings"],
      ]);
      expect(result.accountIds).to.deep.equal([7, 8]);
      expect(result.unmatched).to.deep.equal(["Cashback Card - Ending in 4444", "Gone"]);
    });
  });

  describe("persistence", () => {
    let dbManager;
    let service;
    let accountId;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("csv-multi-account"));
      await dbManager.waitUntilReady();
      service = new CsvMappingService(new CsvColumnMappingRepository(dbManager));
      accountId = await new AccountRepository(dbManager).createAccount("Dining Card", "credit");
    });

    after(async () => {
      await dbManager.close();
    });

    it("saves a mapping with no account, its account column and value matches", async () => {
      const id = await service.saveMapping({
        account_id: null,
        mapping_name: "Multi-account",
        ...MULTI_ACCOUNT_MAPPING,
        account_value_matches: { "Dining Rewards Card - Ending in 3333": accountId },
      });

      const saved = await service.getMappingById(id);
      expect(saved.account_id).to.equal(null);
      expect(saved.account_column).to.equal(1);
      expect(saved.account_value_matches).to.deep.equal({
        "Dining Rewards Card - Ending in 3333": accountId,
      });
      expect((await service.getAllMappings()).map((m) => m.id)).to.include(id);
    });

    it("finds the saved multi-account mapping for the same export", async () => {
      const found = await service.findMultiAccountMapping(MULTI_ACCOUNT_CSV);
      expect(found).to.not.equal(null);
      expect(found.account_column).to.equal(1);
    });

    it("finds no multi-account mapping for a file whose account values it never saw", async () => {
      const other = MULTI_ACCOUNT_CSV.replace(/Dining Rewards Card - Ending in 3333/g, "Other Bank 1");
      expect(await service.findMultiAccountMapping(other)).to.equal(null);
    });

    it("does not match a mapping whose account column is elsewhere", async () => {
      const otherLayout = MULTI_ACCOUNT_CSV.split("\n")
        .map((line) => {
          const cols = line.match(/("[^"]*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ""));
          return [cols[1], cols[0], ...cols.slice(2)].join(",");
        })
        .join("\n");
      expect(await service.findMultiAccountMapping(otherLayout, { account_column: 0 })).to.equal(null);
      expect(await service.findMultiAccountMapping(MULTI_ACCOUNT_CSV, { account_column: 1 })).to.not.equal(null);
    });

    it("keeps single-account mappings free of account fields", async () => {
      const id = await service.saveMapping({
        account_id: accountId,
        mapping_name: "Default",
        ...MULTI_ACCOUNT_MAPPING,
        account_column: null,
      });
      const saved = await service.getMappingById(id);
      expect(saved.account_column).to.equal(null);
      expect(saved.account_value_matches).to.deep.equal({});
    });
  });
});

describe("CsvMappingService.mappingFitsDetection (#505)", () => {
  const service = new CsvMappingService(null);
  const detected = service.detectMapping(MULTI_ACCOUNT_CSV);

  it("fits a saved mapping whose columns all exist and whose date column holds dates", () => {
    expect(service.mappingFitsDetection(MULTI_ACCOUNT_MAPPING, detected)).to.equal(true);
  });

  it("rejects a mapping that points past the file's last column", () => {
    const narrow = service.detectMapping("Date,Description,Amount\n2025-08-01,Tea,-3.00\n");
    expect(service.mappingFitsDetection(MULTI_ACCOUNT_MAPPING, narrow)).to.equal(false);
  });

  it("rejects a mapping whose date column is not a date in this file", () => {
    const shifted = { ...MULTI_ACCOUNT_MAPPING, date_column: 2 };
    expect(service.mappingFitsDetection(shifted, detected)).to.equal(false);
  });
});
