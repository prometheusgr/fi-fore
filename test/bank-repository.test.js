const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { BankRepository } = require("../dist/repositories/BankRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("BankRepository", () => {
  let dbManager;
  let repo;
  let accountRepo;

  before(async () => {
    const dbPath = getTestDatabasePath("bank-repo");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();

    repo = new BankRepository(dbManager);
    accountRepo = new AccountRepository(dbManager);
  });

  after(async () => {
    await dbManager.close();
  });

  describe("create and getById", () => {
    it("should create a bank and retrieve it by id", async () => {
      const id = await repo.create({ name: "Capital One", url: "https://www.capitalone.com/sign-in" });
      expect(id).to.be.a("number");

      const bank = await repo.getById(id);
      expect(bank).to.not.be.null;
      expect(bank.id).to.equal(id);
      expect(bank.name).to.equal("Capital One");
      expect(bank.url).to.equal("https://www.capitalone.com/sign-in");
    });

    it("should return null for non-existent id", async () => {
      const bank = await repo.getById(99999);
      expect(bank).to.be.null;
    });
  });

  describe("getAll", () => {
    it("should return all banks ordered by name", async () => {
      const all = await repo.getAll();
      expect(all).to.be.an("array");
      expect(all.length).to.be.at.least(1);
      // Verify ordering
      for (let i = 1; i < all.length; i++) {
        expect(all[i].name >= all[i - 1].name).to.be.true;
      }
    });
  });

  describe("update", () => {
    it("should update bank name and url", async () => {
      const id = await repo.create({ name: "Old Bank", url: "https://old.bank.com" });
      await repo.update(id, { name: "New Bank", url: "https://new.bank.com" });

      const updated = await repo.getById(id);
      expect(updated.name).to.equal("New Bank");
      expect(updated.url).to.equal("https://new.bank.com");
    });

    it("should update only provided fields", async () => {
      const id = await repo.create({ name: "Partial Update Bank", url: "https://partial.com" });
      await repo.update(id, { name: "Renamed Bank" });

      const updated = await repo.getById(id);
      expect(updated.name).to.equal("Renamed Bank");
      expect(updated.url).to.equal("https://partial.com");
    });
  });

  describe("delete", () => {
    it("should delete a bank", async () => {
      const id = await repo.create({ name: "Delete Me", url: "https://delete.me" });
      await repo.delete(id);

      const deleted = await repo.getById(id);
      expect(deleted).to.be.null;
    });
  });

  describe("getAccountsForBank", () => {
    it("should return accounts linked to a bank", async () => {
      const bankId = await repo.create({ name: "Multi Account Bank", url: "https://multi.bank.com" });
      const acc1 = await accountRepo.createAccount("Checking Account", "cash");
      const acc2 = await accountRepo.createAccount("Credit Account", "credit");

      await accountRepo.updateAccount(acc1, { bank_id: bankId });
      await accountRepo.updateAccount(acc2, { bank_id: bankId });

      const accounts = await repo.getAccountsForBank(bankId);
      expect(accounts).to.be.an("array");
      expect(accounts.length).to.equal(2);
      const ids = accounts.map((a) => a.id);
      expect(ids).to.include(acc1);
      expect(ids).to.include(acc2);
    });

    it("should return empty array when no accounts linked", async () => {
      const bankId = await repo.create({ name: "Empty Bank", url: "https://empty.bank.com" });
      const accounts = await repo.getAccountsForBank(bankId);
      expect(accounts).to.be.an("array");
      expect(accounts.length).to.equal(0);
    });
  });
});
