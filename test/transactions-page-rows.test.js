/**
 * #2428: every transaction on the Transactions page sits on the compact shared row, with a status tag in Days' words,
 * a filled button only where there is work, the rest under ⋯, and rows under month headings.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const { JSDOM } = require("jsdom");

describe("Transactions page rows (#2428)", function () {
  this.timeout(30000);

  const JAN = "2025-01";
  const FEB = "2025-02";
  const sandbox = path.join(process.cwd(), "test", "data", `transactions-page-rows-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath;
  const ids = {};

  async function addTransaction(date, description, amount, account = "Checking", category = "Dining") {
    const res = await request(app)
      .post("/api/transactions")
      .send({ date, account, description, amount, category })
      .expect(201);
    return res.body.data.transaction.id;
  }

  async function page(query = "") {
    const res = await request(app).get(`/api/transactions?dateFrom=${JAN}-01&dateTo=${FEB}-28${query}`).expect(200);
    return new JSDOM(res.text).window.document;
  }

  const rowOf = (doc, id) => doc.querySelector(`[data-testid="txn-row"][data-transaction-id="${id}"]`);
  const tagOf = (row) => row.querySelector('[data-testid="txn-row-status"]').textContent.replace(/\s+/g, " ").trim();
  const menuItems = (row) => [...row.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.replace(/\s+/g, " ").trim());
  const primaries = (row) => [...row.querySelectorAll(".btn-primary")].map((b) => b.textContent.replace(/\s+/g, " ").trim());

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    let dbManager;
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();

    ids.open = await addTransaction(`${FEB}-20`, "Craft Supply Shop", -83.95);
    ids.reviewed = await addTransaction(`${FEB}-18`, "Hair Studio", -37.14);
    ids.matched = await addTransaction(`${FEB}-03`, "Home Loan Payment", -1650);
    ids.out = await addTransaction(`${JAN}-12`, "Card payment", -277.91, "Checking", "Uncategorized");
    ids.into = await addTransaction(`${JAN}-13`, "Payment received", 277.91, "Rewards Card", "Uncategorized");

    await request(app)
      .post("/api/reconciliation/data/bulk-mark-reviewed")
      .send({ forecast_occurrences: [], transaction_ids: [ids.reviewed], month: FEB })
      .expect(200);
    await request(app)
      .post("/api/forecast/items")
      .send({ category: "Dining", amount: -1650, frequency: "once", target_month: FEB, notes: "Home loan", transaction_id: ids.matched })
      .expect(201);
    await request(app)
      .post("/api/transfers/pair")
      .send({ first_transaction_id: ids.out, second_transaction_id: ids.into })
      .expect(200);
  });

  after(async function () {
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  it("lists every transaction on the shared row, with no table and no List/Grouped toggle", async function () {
    const doc = await page();
    const rows = doc.querySelectorAll('[data-testid="txn-row"][data-surface="transactions"]');
    expect(rows.length).to.equal(5);
    expect(doc.querySelector("table.transactions-grid")).to.equal(null);
    expect(doc.querySelector(".view-toggle")).to.equal(null);
    expect(doc.querySelector('[data-controller="transaction-row"]')).to.not.equal(null);
  });

  it("puts a transaction waiting for review under Needs review, with Find Match its one filled button", async function () {
    const row = rowOf(await page(), ids.open);
    expect(tagOf(row)).to.equal("Needs review");
    expect(primaries(row)).to.deep.equal(["Find Match"]);
    expect(menuItems(row)).to.include.members(["Create plan item", "Mark as transfer", "Mark as reviewed", "Delete"]);
  });

  it("reads a reviewed charge with no plan item as Not in the plan, with Return to Needs Review under ⋯ and no filled button", async function () {
    const row = rowOf(await page(), ids.reviewed);
    expect(tagOf(row)).to.equal("Not in the plan");
    expect(primaries(row)).to.deep.equal([]);
    expect(menuItems(row)).to.include("Return to Needs Review");
  });

  it("names the plan item a matched charge belongs to, with Unmatch under ⋯", async function () {
    const row = rowOf(await page(), ids.matched);
    expect(tagOf(row)).to.equal("Matched: Home loan");
    expect(primaries(row)).to.deep.equal([]);
    expect(menuItems(row)).to.include("Unmatch from Home loan");
  });

  it("links each transfer leg to the other, with Unmark transfer under ⋯", async function () {
    const doc = await page();
    const out = rowOf(doc, ids.out);
    const into = rowOf(doc, ids.into);
    expect(tagOf(out)).to.equal("Transfer to Rewards Card");
    expect(tagOf(into)).to.equal("Transfer from Checking");
    expect(out.querySelector('[data-testid="txn-row-other-leg"]').getAttribute("href")).to.include(`highlight=${ids.into}`);
    expect(into.querySelector('[data-testid="txn-row-other-leg"]').getAttribute("href")).to.include(`highlight=${ids.out}`);
    expect(menuItems(out)).to.include("Unmark transfer");
  });

  it("groups the newest-first list under month headings and drops the year from each row's date", async function () {
    const doc = await page();
    const headings = [...doc.querySelectorAll('[data-testid="txn-month-heading"]')].map((h) => h.textContent.replace(/\s+/g, " ").trim());
    expect(headings).to.have.length(2);
    expect(headings[0]).to.match(/February 2025$/);
    expect(headings[1]).to.match(/January 2025$/);
    const date = rowOf(doc, ids.open).querySelector('[data-fact="date"]').textContent;
    expect(date).to.include("Feb 20");
    expect(date).to.not.include("2025");
  });

  it("opens the category pencil as the shared row's picker, and carries no inline handlers", async function () {
    const doc = await page();
    const row = rowOf(doc, ids.open);
    const pencil = row.querySelector('[data-testid="transaction-category-button"]');
    expect(pencil.dataset.action).to.equal("txn-row-edit");
    expect(row.querySelector('[data-testid="transaction-bucket-button"]').closest('[data-fact="bucket"]')).to.not.equal(null);
    expect(doc.querySelector("#transactions-data").innerHTML).to.not.match(/\son(click|change|input)=/);
  });

  it("marks the row a transfer link asked for", async function () {
    const doc = await page(`&highlight=${ids.into}`);
    expect(rowOf(doc, ids.into).dataset.highlighted).to.equal("true");
    expect(rowOf(doc, ids.out).dataset.highlighted).to.equal(undefined);
  });

  it("serves one row's fresh HTML for the Transactions list, so an edit swaps it in place", async function () {
    const res = await request(app).get(`/api/transaction-rows/${ids.matched}?surface=transactions&month=${FEB}`).expect(200);
    const row = new JSDOM(`<ul>${res.text}</ul>`).window.document.querySelector('[data-testid="txn-row"]');
    expect(row.dataset.surface).to.equal("transactions");
    expect(tagOf(row)).to.equal("Matched: Home loan");
  });
});
