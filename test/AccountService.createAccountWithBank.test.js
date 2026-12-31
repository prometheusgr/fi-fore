const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { BankRepository } = require("../dist/repositories/BankRepository");
const { AccountService } = require("../dist/services/AccountService");
const { ValidationError } = require("../dist/errors/AppError");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1638: creating an account and linking its bank is one write, so a bad bank leaves no account behind.
describe("AccountService.createAccountWithBank (#1638)", function () {
  let dbManager;
  let service;
  let accounts;
  let banks;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-with-bank"));
    await dbManager.waitUntilReady();
    accounts = new AccountRepository(dbManager);
    banks = new BankRepository(dbManager);
    service = new AccountService(accounts, banks);
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM accounts");
    await dbManager.runAsync("DELETE FROM banks");
  });

  after(async function () {
    await dbManager.close();
  });

  async function accountNamed(name) {
    return accounts.getAccountByName(name);
  }

  it("creates the account with no bank when none is given", async function () {
    const result = await service.createAccountWithBank("Checking", "cash");
    expect(result.success).to.equal(true);
    expect((await accountNamed("Checking")).bank_id ?? null).to.equal(null);
  });

  it("links an existing bank by id", async function () {
    const bankId = await banks.create({ name: "Example Bank", url: null });
    await service.createAccountWithBank("Checking", "cash", { id: bankId });
    expect((await accountNamed("Checking")).bank_id).to.equal(bankId);
  });

  it("reuses a bank found by name, case-insensitively", async function () {
    const bankId = await banks.create({ name: "Example Bank", url: null });
    await service.createAccountWithBank("Checking", "cash", { name: "example bank", url: null });
    expect((await accountNamed("Checking")).bank_id).to.equal(bankId);
    expect(await banks.getAll()).to.have.length(1);
  });

  it("creates a new bank by name and links it", async function () {
    await service.createAccountWithBank("Checking", "cash", { name: "New Bank", url: "https://new.example" });
    const bank = await banks.getByName("New Bank");
    expect(bank.url).to.equal("https://new.example");
    expect((await accountNamed("Checking")).bank_id).to.equal(bank.id);
  });

  it("rolls the account back when the bank id does not exist", async function () {
    let error;
    try {
      await service.createAccountWithBank("Checking", "cash", { id: 9999 });
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(ValidationError);
    expect(await accountNamed("Checking")).to.equal(null);
  });

  it("rolls the account back on an invalid bank URL, creating no bank", async function () {
    let error;
    try {
      await service.createAccountWithBank("Checking", "cash", { name: "Bad Bank", url: "ftp://nope" });
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(ValidationError);
    expect(await accountNamed("Checking")).to.equal(null);
    expect(await banks.getAll()).to.have.length(0);
  });

  it("sets and clears an account's bank", async function () {
    const bankId = await banks.create({ name: "Example Bank", url: null });
    const { accountId } = await service.createAccountWithBank("Checking", "cash");
    await service.setAccountBank(accountId, bankId);
    expect((await accountNamed("Checking")).bank_id).to.equal(bankId);
    await service.setAccountBank(accountId, null);
    expect((await accountNamed("Checking")).bank_id ?? null).to.equal(null);
  });
});

describe("routes resolve services, not repositories (#1638)", function () {
  const fs = require("fs");
  const path = require("path");
  for (const file of ["accounts.ts", "banks.ts", "forecast.ts"]) {
    it(`src/routes/${file} imports no repository`, function () {
      const source = fs.readFileSync(path.join(__dirname, "../src/routes", file), "utf8");
      expect(source).not.to.match(/from "\.\.\/repositories\//);
    });
  }
});
