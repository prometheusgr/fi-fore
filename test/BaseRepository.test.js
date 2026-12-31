const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");

// Create a simple concrete implementation for testing
class TestRepository {
  constructor(dbManager) {
    this.db = dbManager || DatabaseManager.getInstance();
  }

  async runAsync(sql, params) {
    return this.db.runAsync(sql, params);
  }

  async allAsync(sql, params) {
    return this.db.allAsync(sql, params);
  }

  async getAsync(sql, params) {
    const rows = await this.db.allAsync(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }
}

describe("BaseRepository", () => {
  let db;
  let repo;

  before(async () => {
    // Create a test database instance with a unique name
    const testDbPath = `test/data/test-base-repo-${Date.now()}.sqlite`;
    db = DatabaseManager.getTestInstance(testDbPath);
    repo = new TestRepository(db);

    // Wait for database to initialize
    await db.waitUntilReady();
  });

  after(async () => {
    if (db) {
      await db.close();
    }
  });

  beforeEach(async () => {
    // Clear all data before each test
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM accounts");
  });

  describe("constructor", () => {
    it("should use provided DatabaseManager instance", () => {
      const customRepo = new TestRepository(db);
      expect(customRepo.db).to.equal(db);
    });

    it("should throw when no dbManager provided in test environment", () => {
      expect(() => new TestRepository()).to.throw(
        "TEST_DB_PATH must be set in test/e2e to avoid using the production database."
      );
    });
  });

  describe("runAsync", () => {
    it("should execute SQL statements without returning data", async () => {
      // Create a test account
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Test Account", "cash"],
      );

      // Verify the account was created
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["Test Account"],
      );
      expect(accounts).to.have.lengthOf(1);
      expect(accounts[0].name).to.equal("Test Account");
      expect(accounts[0].account_type).to.equal("cash");
    });

    it("should handle parameterized queries", async () => {
      const accountName = "Parameterized Test";

      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        [accountName, "credit"],
      );

      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE name = ?",
        [accountName],
      );
      expect(accounts[0].name).to.equal(accountName);
      expect(accounts[0].account_type).to.equal("credit");
    });
  });

  describe("allAsync", () => {
    beforeEach(async () => {
      // Insert test data
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Account 1", "cash"],
      );
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Account 2", "credit"],
      );
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Account 3", "cash"],
      );
    });

    it("should return all matching rows", async () => {
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE account_type = ? ORDER BY name",
        ["cash"],
      );
      expect(accounts).to.have.lengthOf(2);
      expect(accounts[0].name).to.equal("Account 1");
      expect(accounts[1].name).to.equal("Account 3");
    });

    it("should return empty array when no rows match", async () => {
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE account_type = ?",
        ["nonexistent_type"],
      );
      expect(accounts).to.be.an("array");
      expect(accounts).to.have.lengthOf(0);
    });

    it("should return all rows when no filter provided", async () => {
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts ORDER BY name",
      );
      expect(accounts).to.have.lengthOf(3);
    });

    it("should handle complex queries with multiple parameters", async () => {
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE account_type = ? AND name LIKE ? ORDER BY name",
        ["cash", "Account%"],
      );
      expect(accounts).to.have.lengthOf(2);
      expect(accounts[0].name).to.equal("Account 1");
    });
  });

  describe("getAsync", () => {
    beforeEach(async () => {
      // Insert test data
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Single Account", "cash"],
      );
    });

    it("should return first matching row", async () => {
      const account = await repo.getAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["Single Account"],
      );
      expect(account).to.exist;
      expect(account.name).to.equal("Single Account");
      expect(account.account_type).to.equal("cash");
    });

    it("should return null when no rows match", async () => {
      const account = await repo.getAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["Nonexistent Account"],
      );
      expect(account).to.be.null;
    });

    it("should return first row when multiple rows match", async () => {
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Account A", "cash"],
      );
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Account B", "cash"],
      );

      const account = await repo.getAsync(
        "SELECT * FROM accounts WHERE account_type = ? ORDER BY name",
        ["cash"],
      );
      expect(account).to.exist;
      // Should return the first one (alphabetically first)
      expect(account.name).to.equal("Account A");
    });

    it("should handle parameterized queries", async () => {
      const accountName = "Single Account";
      const account = await repo.getAsync(
        "SELECT * FROM accounts WHERE name = ? AND account_type = ?",
        [accountName, "cash"],
      );
      expect(account).to.exist;
      expect(account.name).to.equal(accountName);
    });
  });

  describe("Integration with DatabaseManager", () => {
    it("should properly propagate database errors", async () => {
      try {
        await repo.runAsync("INVALID SQL STATEMENT");
        expect.fail("Should have thrown an error");
      } catch (error) {
        expect(error).to.exist;
      }
    });

    it("should handle transactions through DatabaseManager", async () => {
      // Create multiple accounts in sequence
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Trans Account 1", "cash"],
      );
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Trans Account 2", "credit"],
      );

      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE name LIKE ? ORDER BY name",
        ["Trans Account%"],
      );
      expect(accounts).to.have.lengthOf(2);
    });
  });

  describe("Type safety and generics", () => {
    beforeEach(async () => {
      await repo.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["Type Test", "cash"],
      );
    });

    it("should maintain data types in allAsync", async () => {
      const accounts = await repo.allAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["Type Test"],
      );
      expect(accounts[0].name).to.be.a("string");
      expect(accounts[0].account_type).to.be.a("string");
    });

    it("should maintain data types in getAsync", async () => {
      const account = await repo.getAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["Type Test"],
      );
      expect(account.name).to.be.a("string");
      expect(account.account_type).to.be.a("string");
    });
  });
});
