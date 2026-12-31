const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  CsvColumnMappingRepository,
} = require("../dist/repositories/CsvColumnMappingRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("CsvColumnMappingRepository", () => {
  let dbManager;
  let repo;
  let accountRepo;
  let testAccountId;

  before(async () => {
    const dbPath = getTestDatabasePath("csv-mapping-repo");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();

    repo = new CsvColumnMappingRepository(dbManager);
    accountRepo = new AccountRepository(dbManager);

    // Create a test account
    testAccountId = await accountRepo.createAccount("Test Checking", "cash");
  });

  after(async () => {
    await dbManager.close();
  });

  describe("save and getByAccountId", () => {
    it("should save a mapping and retrieve it by account ID", async () => {
      const mapping = {
        account_id: testAccountId,
        mapping_name: "Default",
        date_column: 0,
        date_format: "MM/DD/YYYY",
        description_columns: [1, 2],
        amount_column: 3,
        debit_column: null,
        credit_column: null,
        type_indicator_column: null,
        invert_sign: false,
        category_column: null,
        balance_column: null,
        skip_header_rows: 1,
      };

      const id = await repo.save(mapping);
      expect(id).to.be.a("number");

      const saved = await repo.getByAccountId(testAccountId);
      expect(saved).to.not.be.null;
      expect(saved.id).to.equal(id);
      expect(saved.account_id).to.equal(testAccountId);
      expect(saved.mapping_name).to.equal("Default");
      expect(saved.date_column).to.equal(0);
      expect(saved.date_format).to.equal("MM/DD/YYYY");
      expect(saved.description_columns).to.deep.equal([1, 2]);
      expect(saved.amount_column).to.equal(3);
      expect(saved.debit_column).to.be.null;
      expect(saved.credit_column).to.be.null;
      expect(saved.invert_sign).to.be.false;
      expect(saved.category_column).to.be.null;
      expect(saved.skip_header_rows).to.equal(1);
    });
  });

  describe("getById", () => {
    it("should retrieve a mapping by its ID", async () => {
      const existing = await repo.getByAccountId(testAccountId);
      const found = await repo.getById(existing.id);
      expect(found).to.not.be.null;
      expect(found.id).to.equal(existing.id);
    });

    it("should return null for non-existent ID", async () => {
      const found = await repo.getById(99999);
      expect(found).to.be.null;
    });
  });

  describe("update", () => {
    it("should update specific fields", async () => {
      const existing = await repo.getByAccountId(testAccountId);

      await repo.update(existing.id, {
        date_format: "YYYY-MM-DD",
        invert_sign: true,
      });

      const updated = await repo.getById(existing.id);
      expect(updated.date_format).to.equal("YYYY-MM-DD");
      expect(updated.invert_sign).to.be.true;
      // Unchanged fields should remain
      expect(updated.date_column).to.equal(0);
      expect(updated.description_columns).to.deep.equal([1, 2]);
    });

    it("should do nothing when no fields provided", async () => {
      const existing = await repo.getByAccountId(testAccountId);
      await repo.update(existing.id, {});
      const unchanged = await repo.getById(existing.id);
      expect(unchanged.date_format).to.equal("YYYY-MM-DD");
    });
  });

  describe("getAll", () => {
    it("should return all mappings", async () => {
      const all = await repo.getAll();
      expect(all).to.be.an("array");
      expect(all.length).to.be.at.least(1);
    });
  });

  describe("multiple mappings per account", () => {
    it("should preserve distinct mappings for the same account", async () => {
      const mappingOne = {
        account_id: testAccountId,
        mapping_name: "Alpha",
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

      const mappingTwo = {
        ...mappingOne,
        mapping_name: "Beta",
        date_format: "YYYY-MM-DD",
        skip_header_rows: 2,
      };

      const firstId = await repo.save(mappingOne);
      const secondId = await repo.save(mappingTwo);

      const latest = await repo.getByAccountId(testAccountId);
      expect(latest.id).to.equal(secondId);
      expect(latest.mapping_name).to.equal("Beta");

      const all = await repo.getAll();
      const accountMappings = all.filter(
        (mapping) =>
          mapping.account_id === testAccountId &&
          ["Alpha", "Beta"].includes(mapping.mapping_name),
      );
      expect(accountMappings).to.have.length(2);

      await repo.delete(firstId);
      expect(await repo.getById(firstId)).to.be.null;
      expect(await repo.getById(secondId)).to.not.be.null;
    });
  });

  describe("delete", () => {
    it("should delete a mapping", async () => {
      const existing = await repo.getByAccountId(testAccountId);
      await repo.delete(existing.id);

      const deleted = await repo.getById(existing.id);
      expect(deleted).to.be.null;
    });
  });

  describe("getByAccountId with no mapping", () => {
    it("should return null when no mapping exists for the account", async () => {
      const result = await repo.getByAccountId(99999);
      expect(result).to.be.null;
    });
  });

  describe("save with split debit/credit", () => {
    it("should save and retrieve a mapping with debit/credit columns", async () => {
      const secondAccountId = await accountRepo.createAccount(
        "Test Credit Card",
        "credit",
      );

      const mapping = {
        account_id: secondAccountId,
        mapping_name: "Default",
        date_column: 0,
        date_format: "MM/DD/YYYY",
        description_columns: [1],
        amount_column: null,
        debit_column: 2,
        credit_column: 3,
        type_indicator_column: null,
        invert_sign: true,
        category_column: 4,
        balance_column: null,
        skip_header_rows: 1,
      };

      const id = await repo.save(mapping);
      const saved = await repo.getById(id);

      expect(saved.amount_column).to.be.null;
      expect(saved.debit_column).to.equal(2);
      expect(saved.credit_column).to.equal(3);
      expect(saved.invert_sign).to.be.true;
      expect(saved.category_column).to.equal(4);
    });
  });

  describe("save with type indicator column", () => {
    it("should save and retrieve a mapping with type_indicator_column", async () => {
      const accountId = await accountRepo.createAccount(
        "Test Capital One",
        "cash",
      );

      const mapping = {
        account_id: accountId,
        mapping_name: "Default",
        date_column: 2,
        date_format: "M/D/YYYY",
        description_columns: [1],
        amount_column: 4,
        debit_column: null,
        credit_column: null,
        type_indicator_column: 3,
        invert_sign: false,
        category_column: null,
        balance_column: null,
        skip_header_rows: 1,
      };

      const id = await repo.save(mapping);
      const saved = await repo.getById(id);

      expect(saved.type_indicator_column).to.equal(3);
      expect(saved.amount_column).to.equal(4);
      expect(saved.debit_column).to.be.null;
      expect(saved.credit_column).to.be.null;
    });
  });
});
