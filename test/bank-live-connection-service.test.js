const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const {
  BankLiveConnectionRepository,
} = require("../dist/repositories/BankLiveConnectionRepository");
const {
  BankLiveConnectionService,
} = require("../dist/services/BankLiveConnectionService");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("BankLiveConnectionService", () => {
  let dbManager;
  let accountRepo;
  let service;
  let repo;

  before(async () => {
    const dbPath = getTestDatabasePath("bank-live-connection-service");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();

    accountRepo = new AccountRepository(dbManager);
    repo = new BankLiveConnectionRepository(dbManager);
    service = new BankLiveConnectionService(repo, accountRepo);
  });

  after(async () => {
    await dbManager.close();
  });

  async function expectRejection(promise, messagePart) {
    try {
      await promise;
      expect.fail(`Expected an error including "${messagePart}"`);
    } catch (err) {
      expect(err.message).to.include(messagePart);
    }
  }

  describe("replaceProviderConnections", () => {
    it("reports a new-account name taken mid-save as a conflict, whatever the SQLite message says", async () => {
      const original = repo.replaceForProvider;
      repo.replaceForProvider = async () => {
        await accountRepo.createAccount("Raced Name", "cash");
        throw Object.assign(new Error("some future wording"), { code: "SQLITE_CONSTRAINT_UNIQUE" });
      };
      try {
        await expectRejection(
          service.replaceProviderConnections(
            "simplefin",
            [{ externalAccountId: "ACT-R", newAccount: { name: "Raced Name", accountType: "cash", bankName: null } }],
            ["ACT-R"],
          ),
          "new names already exists",
        );
      } finally {
        repo.replaceForProvider = original;
      }
    });
  });

  describe("updateStatus", () => {
    it("should reject an invalid sync status", async () => {
      const accountId = await accountRepo.createAccount("Invalid Status", "cash");
      await service.createConnection(accountId, "simplefin", "ACT-1");

      await expectRejection(
        service.updateStatus(accountId, { sync_status: "conected" }),
        "Invalid sync status",
      );
    });

    it("accepts needs_reauth and stores it (#740)", async () => {
      const accountId = await accountRepo.createAccount("Needs Reauth", "cash");
      await service.createConnection(accountId, "simplefin", "ACT-3");

      await service.updateStatus(accountId, { sync_status: "needs_reauth" });

      expect((await service.getByAccountId(accountId)).sync_status).to.equal("needs_reauth");
    });

    it("should accept a valid sync status", async () => {
      const accountId = await accountRepo.createAccount("Valid Status", "cash");
      await service.createConnection(accountId, "simplefin", "ACT-2");

      await service.updateStatus(accountId, { sync_status: "connected" });

      const connection = await service.getByAccountId(accountId);
      expect(connection.sync_status).to.equal("connected");
    });
  });

  describe("createConnection", () => {
    it("should require a provider", async () => {
      const accountId = await accountRepo.createAccount("No Provider", "cash");
      await expectRejection(
        service.createConnection(accountId, " ", "ACT-3"),
        "Provider is required",
      );
    });

    it("should require an external account id", async () => {
      const accountId = await accountRepo.createAccount("No External Id", "cash");
      await expectRejection(
        service.createConnection(accountId, "simplefin", ""),
        "External account id is required",
      );
    });

    it("should reject a second connection for the same account", async () => {
      const accountId = await accountRepo.createAccount("Duplicate Connection", "cash");
      await service.createConnection(accountId, "simplefin", "ACT-4");

      await expectRejection(
        service.createConnection(accountId, "simplefin", "ACT-5"),
        "already has a live connection",
      );
    });

    it("should reject concurrent creates for the same account with the domain error (#195)", async () => {
      const accountId = await accountRepo.createAccount("Concurrent Connection", "cash");

      const results = await Promise.allSettled([
        service.createConnection(accountId, "simplefin", "ACT-6"),
        service.createConnection(accountId, "simplefin", "ACT-7"),
      ]);

      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).to.have.length(1);
      expect(rejected[0].reason.message).to.include("already has a live connection");
    });

    it("should report a missing account as not found", async () => {
      try {
        await service.createConnection(999999, "simplefin", "ACT-NO-ACCOUNT");
        expect.fail("Expected a not-found error");
      } catch (err) {
        expect(err.statusCode).to.equal(404);
      }
    });

    it("should reject linking a provider account that is already linked elsewhere", async () => {
      const first = await accountRepo.createAccount("Linked First", "cash");
      const second = await accountRepo.createAccount("Linked Second", "cash");
      await service.createConnection(first, "simplefin", "ACT-SHARED");

      await expectRejection(
        service.createConnection(second, "simplefin", "ACT-SHARED"),
        "already linked",
      );
    });

    it("stores no date the household chose: where bank history starts is worked out at each sync (#2173)", async () => {
      const accountId = await accountRepo.createAccount("No Cutover", "cash");
      await service.createConnection(accountId, "simplefin", "ACT-NOCUT");

      expect(await service.getByAccountId(accountId)).not.to.have.property("cutover_date");
    });
  });
});
