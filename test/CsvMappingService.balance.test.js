const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
} = require("./helpers/testDatabase");
const {
  CsvMappingService,
} = require("../dist/services/CsvMappingService");
const {
  CsvColumnMappingRepository,
} = require("../dist/repositories/CsvColumnMappingRepository");

describe("CsvMappingService.applyMapping with balance column", () => {
  let service;
  let dbManager;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    const testDbPath = getTestDatabasePath("csv-mapping-balance");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    const repo = new CsvColumnMappingRepository(dbManager);
    service = new CsvMappingService(repo);

    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  it("should include balance column in output when balance_column is set", () => {
    const csv = [
      "Date,Description,Amount,Balance",
      "03/15/2026,Coffee Shop,-4.50,1495.50",
      "03/16/2026,Paycheck,2000.00,3495.50",
    ].join("\n");

    const result = service.applyMapping(
      csv,
      {
        date_column: 0,
        date_format: "MM/DD/YYYY",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        type_indicator_column: null,
        invert_sign: false,
        category_column: null,
        balance_column: 3,
        skip_header_rows: 1,
      },
      "Savings"
    );

    const lines = result.split("\n");
    expect(lines[0]).to.equal("date,description,amount,account,category,balance");
    expect(lines).to.have.lengthOf(3); // header + 2 data rows

    // Check last row has balance
    const lastRow = lines[2].split(",");
    expect(lastRow[5]).to.equal("3495.5");
  });

  it("should not include balance column when balance_column is null", () => {
    const csv = [
      "Date,Description,Amount",
      "03/15/2026,Coffee Shop,-4.50",
    ].join("\n");

    const result = service.applyMapping(
      csv,
      {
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
      },
      "Checking"
    );

    const lines = result.split("\n");
    expect(lines[0]).to.equal("date,description,amount,account,category");
    // Should only have 5 columns, not 6
    const dataRow = lines[1].split(",");
    expect(dataRow).to.have.lengthOf(5);
  });

  it("should parse balance values with currency symbols", () => {
    const csv = [
      "Date,Description,Amount,Balance",
      '03/15/2026,Coffee Shop,-4.50,"$1,495.50"',
    ].join("\n");

    const result = service.applyMapping(
      csv,
      {
        date_column: 0,
        date_format: "MM/DD/YYYY",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        type_indicator_column: null,
        invert_sign: false,
        category_column: null,
        balance_column: 3,
        skip_header_rows: 1,
      },
      "Savings"
    );

    const lines = result.split("\n");
    const dataRow = lines[1].split(",");
    expect(dataRow[5]).to.equal("1495.5");
  });
});
