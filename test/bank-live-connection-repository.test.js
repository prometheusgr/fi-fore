const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { BankRepository } = require("../dist/repositories/BankRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const {
  BankLiveConnectionRepository,
} = require("../dist/repositories/BankLiveConnectionRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("BankLiveConnectionRepository", () => {
  let dbManager;
  let bankRepo;
  let accountRepo;
  let repo;

  before(async () => {
    const dbPath = getTestDatabasePath("bank-live-connection-repo");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();

    bankRepo = new BankRepository(dbManager);
    accountRepo = new AccountRepository(dbManager);
    repo = new BankLiveConnectionRepository(dbManager);
  });

  after(async () => {
    await dbManager.close();
  });

  async function createAccount(name, bankId = null) {
    const accountId = await accountRepo.createAccount(name, "cash");
    if (bankId) await accountRepo.updateAccount(accountId, { bank_id: bankId });
    return accountId;
  }

  describe("create and getByAccountId", () => {
    it("should create a live connection and retrieve it by account id", async () => {
      const accountId = await createAccount("Live Checking");

      const id = await repo.create({
        account_id: accountId,
        provider: "simplefin",
        external_account_id: "ACT-123",
      });
      expect(id).to.be.a("number");

      const connection = await repo.getByAccountId(accountId);
      expect(connection.account_id).to.equal(accountId);
      expect(connection.provider).to.equal("simplefin");
      expect(connection.external_account_id).to.equal("ACT-123");
      expect(connection.sync_status).to.equal("disconnected");
      expect(connection.last_synced_at).to.be.null;
      expect(connection.last_error).to.be.null;
    });

    it("should return null when the account has no live connection", async () => {
      const accountId = await createAccount("Manual Only");
      expect(await repo.getByAccountId(accountId)).to.be.null;
    });

    it("should allow several linked accounts at the same bank", async () => {
      const bankId = await bankRepo.create({ name: "Multi Account Bank", url: null });
      const checking = await createAccount("Multi Checking", bankId);
      const savings = await createAccount("Multi Savings", bankId);

      await repo.create({ account_id: checking, provider: "simplefin", external_account_id: "ACT-C" });
      await repo.create({ account_id: savings, provider: "simplefin", external_account_id: "ACT-S" });

      expect(await repo.getByAccountId(checking)).to.not.be.null;
      expect(await repo.getByAccountId(savings)).to.not.be.null;
    });

    it("should reject linking one provider account to two fi-fore accounts", async () => {
      const first = await createAccount("First Link");
      const second = await createAccount("Second Link");
      await repo.create({ account_id: first, provider: "simplefin", external_account_id: "ACT-DUP" });

      let error;
      try {
        await repo.create({ account_id: second, provider: "simplefin", external_account_id: "ACT-DUP" });
      } catch (err) {
        error = err;
      }
      expect(error, "expected a unique constraint error").to.exist;
    });
  });

  describe("getAll", () => {
    it("should list every connection with its account and bank name", async () => {
      const bankId = await bankRepo.create({ name: "Listing Bank", url: null });
      const accountId = await createAccount("Listing Checking", bankId);
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-LIST" });

      const listed = (await repo.getAll()).find((c) => c.account_id === accountId);
      expect(listed.account_name).to.equal("Listing Checking");
      expect(listed.bank_name).to.equal("Listing Bank");
    });

    it("should list a connection whose account has no bank", async () => {
      const accountId = await createAccount("Bankless Checking");
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-NOBANK" });

      const listed = (await repo.getAll()).find((c) => c.account_id === accountId);
      expect(listed.bank_name).to.be.null;
    });
  });

  describe("update", () => {
    it("should update sync status, last_synced_at, and last_error", async () => {
      const accountId = await createAccount("Status Checking");
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-STATUS" });

      await repo.update(accountId, {
        sync_status: "connected",
        last_synced_at: "2026-09-26T12:00:00.000Z",
        last_error: null,
      });

      const updated = await repo.getByAccountId(accountId);
      expect(updated.sync_status).to.equal("connected");
      expect(updated.last_synced_at).to.equal("2026-09-26T12:00:00.000Z");
      expect(updated.last_error).to.be.null;
    });

    it("should record an error status and message", async () => {
      const accountId = await createAccount("Error Checking");
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-ERR" });

      await repo.update(accountId, { sync_status: "error", last_error: "token revoked" });

      const updated = await repo.getByAccountId(accountId);
      expect(updated.sync_status).to.equal("error");
      expect(updated.last_error).to.equal("token revoked");
    });
  });

  describe("delete", () => {
    it("should delete a live connection", async () => {
      const accountId = await createAccount("Delete Checking");
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-DEL" });

      await repo.delete(accountId);

      expect(await repo.getByAccountId(accountId)).to.be.null;
    });
  });

  describe("cascade delete", () => {
    it("should remove the live connection when its account is deleted", async () => {
      const accountId = await createAccount("Cascade Checking");
      await repo.create({ account_id: accountId, provider: "simplefin", external_account_id: "ACT-CASCADE" });

      await dbManager.runAsync("DELETE FROM accounts WHERE id = ?", [accountId]);

      expect(await repo.getByAccountId(accountId)).to.be.null;
    });
  });
});
