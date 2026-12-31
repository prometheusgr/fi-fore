/**
 * #2689: Ask about it on a Needs Review charge. GET /api/transaction-rows/:id/ask serves the inline form,
 * POST sends back the mail draft's link and notes the charge; the row then shows the note.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const { JSDOM } = require("jsdom");

describe("Ask about it routes (#2689)", function () {
  this.timeout(15000);

  const MONTH = "2026-01";
  const sandbox = path.join(process.cwd(), "test", "data", `ask-about-route-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath, chargeId;

  const doc = (html) => new JSDOM(`<div>${html}</div>`).window.document;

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
    const res = await request(app)
      .post("/api/transactions")
      .send({ date: `${MONTH}-18`, account: "Checking", description: "Venmo <Pat>", amount: -75, category: "Uncategorized" })
      .expect(201);
    chargeId = res.body.data.transaction.id;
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

  async function needsReviewRow() {
    const res = await request(app).get(`/api/transaction-rows/${chargeId}?surface=needs-review&month=${MONTH}`).expect(200);
    return doc(res.text).querySelector('[data-testid="txn-row"]');
  }

  it("offers Ask about it in the row's Other menu", async function () {
    const item = (await needsReviewRow()).querySelector('[data-action="ask-about-open"]');
    expect(item.getAttribute("role")).to.equal("menuitem");
    expect(item.textContent.trim()).to.equal("Ask about it");
  });

  it("serves the inline form: labelled address, subject and message fields, prefilled and escaped", async function () {
    const res = await request(app).get(`/api/transaction-rows/${chargeId}/ask`).expect(200);
    const form = doc(res.text).querySelector('[data-testid="ask-about-form"]');
    const to = form.querySelector('[data-testid="ask-about-recipient"]');
    const body = form.querySelector('[data-testid="ask-about-body"]');

    expect(form.dataset.transactionId).to.equal(String(chargeId));
    expect(to.getAttribute("type")).to.equal("email");
    expect(to.value).to.equal("");
    expect(form.querySelector(`label[for="${to.id}"]`).textContent.trim()).to.equal("Who to ask");
    expect(form.querySelector(`label[for="${body.id}"]`).textContent.trim()).to.equal("Message");
    expect(body.value).to.equal("Hey, there's a $75.00 Venmo <Pat> charge on Jan 18. Do you remember what it was for?");
    const subject = form.querySelector('[data-testid="ask-about-subject"]');
    expect(form.querySelector(`label[for="${subject.id}"]`).textContent.trim()).to.equal("Subject");
    expect(subject.value).to.equal("Question about a $75.00 Venmo <Pat> charge");
    expect(res.text).not.to.contain("<Pat>");
    expect(form.querySelectorAll("[onclick], [onchange], [onsubmit]")).to.have.length(0);
  });

  it("answers a send with the draft link and notes the charge, which stays in Needs Review with its note shown", async function () {
    const res = await request(app)
      .post(`/api/transaction-rows/${chargeId}/ask`)
      .send({ recipient: "partner@example.com", subject: "Question about a $75.00 Venmo charge", body: "What was this?" })
      .expect(200);
    expect(res.body.data.mailto).to.match(/^mailto:partner@example\.com\?subject=Question%20about/);
    expect(res.body.data.note).to.match(/^Asked partner@example\.com on \d{4}-\d{2}-\d{2}$/);

    const row = await needsReviewRow();
    expect(row.querySelector('[data-fact="note"]').textContent).to.include(res.body.data.note);
    expect(row.querySelector('[data-action="mark-row-reviewed"]'), "still needs review").to.exist;
  });

  it("prefills the address it was last sent to", async function () {
    const res = await request(app).get(`/api/transaction-rows/${chargeId}/ask`).expect(200);
    expect(doc(res.text).querySelector('[data-testid="ask-about-recipient"]').value).to.equal("partner@example.com");
  });

  it("refuses a list of addresses with a 400 and a message the form can show", async function () {
    const res = await request(app)
      .post(`/api/transaction-rows/${chargeId}/ask`)
      .send({ recipient: "a@x.example,b@y.example", subject: "Hi", body: "What?" })
      .expect(400);
    expect(res.body.error.message).to.equal("Enter one email address, like partner@example.com.");
  });

  it("answers 404 for a charge that doesn't exist", async function () {
    await request(app).get(`/api/transaction-rows/999999/ask`).expect(404);
  });
});
