const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("TransferService (#804)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let service;

  async function addTx(account, amount, extra = {}) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      ["2026-02-01", account, "t", amount, extra.category ?? "Uncategorized"],
    );
    const rows = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(rows[0].id);
  }

  const row = async (id) =>
    (await dbManager.allAsync("SELECT * FROM transactions WHERE id = ?", [id]))[0];

  before(async () => {
    dbPath = getTestDatabasePath("transfer-service");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    for (const [name, type] of [["Checking", "cash"], ["Savings", "investment"], ["Card", "credit"]]) {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    }
    service = ServiceContainer.forDatabase(dbManager).get("transferService");
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("pairs an outflow and an inflow in different accounts into one transfer", async () => {
    const out = await addTx("Checking", -500);
    const into = await addTx("Savings", 500);

    const transferId = await service.pair(out, into);

    expect((await row(out)).transfer_id).to.equal(transferId);
    expect((await row(into)).transfer_id).to.equal(transferId);
    const [t] = await dbManager.allAsync("SELECT * FROM transfers WHERE id = ?", [transferId]);
    const [checking] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'Checking'");
    const [savings] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'Savings'");
    expect(Number(t.from_account_id)).to.equal(Number(checking.id));
    expect(Number(t.to_account_id)).to.equal(Number(savings.id));
  });

  it("derives direction from the sign, whatever the argument order", async () => {
    const out = await addTx("Checking", -50);
    const into = await addTx("Card", 50);
    const transferId = await service.pair(into, out);
    const [t] = await dbManager.allAsync("SELECT * FROM transfers WHERE id = ?", [transferId]);
    const [checking] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'Checking'");
    expect(Number(t.from_account_id)).to.equal(Number(checking.id));
  });

  it("rejects two transactions in the same account", async () => {
    const a = await addTx("Checking", -10);
    const b = await addTx("Checking", 10);
    let error;
    await service.pair(a, b).catch((e) => (error = e));
    expect(error.message).to.match(/different accounts/);
    expect((await row(a)).transfer_id).to.equal(null);
  });

  it("rejects two outflows", async () => {
    const a = await addTx("Checking", -10);
    const b = await addTx("Savings", -10);
    let error;
    await service.pair(a, b).catch((e) => (error = e));
    expect(error.message).to.match(/outflow and one inflow/);
  });

  it("rejects pairing a transaction that is already in a transfer, leaving it intact", async () => {
    const out = await addTx("Checking", -70);
    const into = await addTx("Savings", 70);
    const other = await addTx("Card", 70);
    const transferId = await service.pair(out, into);

    let error;
    await service.pair(out, other).catch((e) => (error = e));

    expect(error.message).to.match(/already part of a transfer/);
    expect((await row(out)).transfer_id).to.equal(transferId);
    expect((await row(other)).transfer_id).to.equal(null);
    const [{ n }] = await dbManager.allAsync("SELECT COUNT(*) AS n FROM transfers WHERE id = ?", [transferId]);
    expect(Number(n)).to.equal(1);
  });

  it("rejects a missing transaction", async () => {
    const a = await addTx("Checking", -10);
    let error;
    await service.pair(a, 999999).catch((e) => (error = e));
    expect(error.message).to.match(/not found/);
  });

  for (const leg of ["outflow", "inflow"]) {
    it(`unpairs from the ${leg} and restores both transactions`, async () => {
      const out = await addTx("Checking", -120, { category: "Groceries" });
      const into = await addTx("Savings", 120, { category: "Income" });
      const beforeOut = await row(out);
      const beforeInto = await row(into);
      const transferId = await service.pair(out, into);

      await service.unpair(leg === "outflow" ? out : into);

      expect(await row(out)).to.deep.equal(beforeOut);
      expect(await row(into)).to.deep.equal(beforeInto);
      const rows = await dbManager.allAsync("SELECT id FROM transfers WHERE id = ?", [transferId]);
      expect(rows).to.have.length(0);
    });
  }

  it("rejects unpairing a transaction that is not in a transfer", async () => {
    const a = await addTx("Checking", -5);
    let error;
    await service.unpair(a).catch((e) => (error = e));
    expect(error.message).to.match(/not part of a transfer/);
  });

  it("lets a transaction be paired again after unpair", async () => {
    const out = await addTx("Checking", -33);
    const into = await addTx("Savings", 33);
    await service.pair(out, into);
    await service.unpair(out);
    const again = await service.pair(out, into);
    expect((await row(into)).transfer_id).to.equal(again);
  });
});

describe("TransferService.markAsTransfer (#806)", function () {
  this.timeout(30000);

  let dbManager, dbPath, service;

  const ids = async () => {
    const rows = await dbManager.allAsync("SELECT id, name FROM accounts");
    return Object.fromEntries(rows.map((r) => [r.name, Number(r.id)]));
  };
  async function addTx(account, amount) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'CARD PAYMENT', ?, 'Uncategorized')",
      [account, amount],
    );
    return Number((await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions"))[0].id);
  }
  const row = async (id) => (await dbManager.allAsync("SELECT * FROM transactions WHERE id = ?", [id]))[0];

  before(async () => {
    dbPath = getTestDatabasePath("transfer-mark");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    for (const [name, type] of [["Checking", "cash"], ["Card", "credit"]]) {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    }
    service = ServiceContainer.forDatabase(dbManager).get("transferService");
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("marks an outflow as a transfer from its own account to the chosen one", async () => {
    const a = await ids();
    const tx = await addTx("Checking", -250);
    const transferId = await service.markAsTransfer(tx, a.Card);
    expect((await row(tx)).transfer_id).to.equal(transferId);
    const [t] = await dbManager.allAsync("SELECT * FROM transfers WHERE id = ?", [transferId]);
    expect(Number(t.from_account_id)).to.equal(a.Checking);
    expect(Number(t.to_account_id)).to.equal(a.Card);
  });

  it("marks an inflow as a transfer from the chosen account to its own", async () => {
    const a = await ids();
    const tx = await addTx("Card", 80);
    const transferId = await service.markAsTransfer(tx, a.Checking);
    const [t] = await dbManager.allAsync("SELECT * FROM transfers WHERE id = ?", [transferId]);
    expect(Number(t.from_account_id)).to.equal(a.Checking);
    expect(Number(t.to_account_id)).to.equal(a.Card);
  });

  it("rejects the transaction's own account, an unknown account and a transaction already in a transfer", async () => {
    const a = await ids();
    const tx = await addTx("Checking", -5);
    const errs = [];
    await service.markAsTransfer(tx, a.Checking).catch((e) => errs.push(e.message));
    await service.markAsTransfer(tx, 99999).catch((e) => errs.push(e.message));
    await service.markAsTransfer(tx, a.Card);
    await service.markAsTransfer(tx, a.Card).catch((e) => errs.push(e.message));
    expect(errs[0]).to.match(/different accounts/);
    expect(errs[1]).to.match(/known account/);
    expect(errs[2]).to.match(/already part of a transfer/);
  });

  it("unpair undoes a lone mark and restores the transaction", async () => {
    const a = await ids();
    const tx = await addTx("Checking", -60);
    const before = await row(tx);
    await service.markAsTransfer(tx, a.Card);
    await service.unpair(tx);
    expect(await row(tx)).to.deep.equal(before);
  });

  it("marks a transaction whose account name differs only by whitespace (#822)", async () => {
    const a = await ids();
    const tx = await addTx("Checking ", -15);
    const transferId = await service.markAsTransfer(tx, a.Card);
    expect((await row(tx)).transfer_id).to.equal(transferId);
  });

  it("refuses a leg linked between the check and the write, leaving no orphan transfer (#822)", async () => {
    const a = await ids();
    const tx = await addTx("Checking", -25);
    await service.markAsTransfer(tx, a.Card);
    const before = Number((await dbManager.allAsync("SELECT COUNT(*) AS n FROM transfers"))[0].n);
    let error;
    await service.transferRepo
      .createTransfer(a.Checking, a.Card, [tx])
      .catch((e) => (error = e));
    expect(error?.message).to.match(/already part of a transfer/);
    const after = Number((await dbManager.allAsync("SELECT COUNT(*) AS n FROM transfers"))[0].n);
    expect(after).to.equal(before);
  });
});
