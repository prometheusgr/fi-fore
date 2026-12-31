/**
 * #1481: GET /api/transaction-rows/:id serves one shared row for a list, so an edit swaps it in place;
 * GET /api/transaction-rows/:id/picker serves its inline picker. Days › Reviewed is the first list.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const { JSDOM } = require("jsdom");

describe("Transaction row fragment routes (#1481)", function () {
  this.timeout(15000);

  const MONTH = "2026-01";
  const sandbox = path.join(process.cwd(), "test", "data", `transaction-rows-route-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath, reviewedId, openId;

  async function addTransaction(description, category = "Dining") {
    const res = await request(app)
      .post("/api/transactions")
      .send({ date: `${MONTH}-06`, account: "Checking", description, amount: -18, category })
      .expect(201);
    return res.body.data.transaction.id;
  }

  const doc = (html) => new JSDOM(`<ul>${html}</ul>`).window.document;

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
    reviewedId = await addTransaction("Corner <Shop>");
    openId = await addTransaction("Still open");
    await request(app)
      .post("/api/reconciliation/data/bulk-mark-reviewed")
      .send({ forecast_occurrences: [], transaction_ids: [reviewedId], month: MONTH })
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

  it("serves a reviewed transaction's row as the Reviewed list shows it", async function () {
    const res = await request(app)
      .get(`/api/transaction-rows/${reviewedId}?surface=reviewed&month=${MONTH}`)
      .expect(200);
    const row = doc(res.text).querySelector('[data-testid="txn-row"]');

    expect(row.dataset.transactionId).to.equal(String(reviewedId));
    expect(row.querySelector(".txn-row-desc").textContent.trim()).to.equal("Corner <Shop>");
    expect(row.querySelector('[data-fact="account"]').textContent).to.include("Checking");
    expect(row.querySelector('[data-testid="txn-row-reviewed-how"]').textContent.trim()).to.equal("Marked reviewed");
  });

  it("serves an open transaction's row as Needs Review shows it (#2046)", async function () {
    const res = await request(app)
      .get(`/api/transaction-rows/${openId}?surface=needs-review&month=${MONTH}`)
      .expect(200);
    const row = doc(res.text).querySelector('[data-testid="txn-row"]');

    expect(row.dataset.surface).to.equal("needs-review");
    expect(row.querySelector(".transaction-checkbox").dataset.transactionId).to.equal(String(openId));
    expect(row.querySelector('[data-action="mark-row-reviewed"]').textContent.trim()).to.equal("Mark as reviewed");
    expect(row.querySelector('[data-fact="bucket"]')).to.not.equal(null);
  });

  it("answers 404 for a reviewed transaction on Needs Review", async function () {
    await request(app).get(`/api/transaction-rows/${reviewedId}?surface=needs-review&month=${MONTH}`).expect(404);
  });

  it("serves the bucket picker with Use default chosen until the row overrides it (#2046)", async function () {
    const res = await request(app).get(`/api/transaction-rows/${openId}/picker?field=bucket`).expect(200);
    const picker = new JSDOM(res.text).window.document.querySelector('[data-testid="txn-row-picker"]');
    const select = picker.querySelector("select");

    expect(picker.dataset.field).to.equal("bucket");
    expect(picker.querySelector(`label[for="${select.id}"]`).textContent.trim()).to.equal("Bucket");
    expect(select.options[0].textContent.trim()).to.equal("Use default");
    expect(select.options.length).to.be.greaterThan(1);
    expect(select.value).to.equal("");
  });

  it("shows the word Override and the chosen bucket after an override is saved (#2046)", async function () {
    const pickerRes = await request(app).get(`/api/transaction-rows/${openId}/picker?field=bucket`).expect(200);
    const option = new JSDOM(pickerRes.text).window.document.querySelectorAll("select option")[1];
    await request(app)
      .patch(`/api/transactions/${openId}/budget-category`)
      .send({ ruleCategoryId: Number(option.value) })
      .expect(200);

    const res = await request(app)
      .get(`/api/transaction-rows/${openId}?surface=needs-review&month=${MONTH}`)
      .expect(200);
    const bucket = doc(res.text).querySelector('[data-fact="bucket"]');
    expect(bucket.querySelector(".txn-row-value").textContent.trim()).to.equal(option.textContent.trim());
    expect(bucket.querySelector(".txn-row-override").textContent.trim()).to.equal("Override");

    const again = await request(app).get(`/api/transaction-rows/${openId}/picker?field=bucket`).expect(200);
    expect(new JSDOM(again.text).window.document.querySelector("select").value).to.equal(option.value);
  });

  describe("bucket for every charge of a category (#2424)", function () {
    let first, second, buckets;
    const bucketOf = async (id) => {
      const res = await request(app).get(`/api/transaction-rows/${id}?surface=needs-review&month=${MONTH}`).expect(200);
      return doc(res.text).querySelector('[data-fact="bucket"]');
    };

    before(async function () {
      await request(app).post("/api/categories/quick").send({ name: "Hobby 2424" }).expect(200);
      first = await addTransaction("Model shop", "Hobby 2424");
      second = await addTransaction("Paint shop", "Hobby 2424");
      const picker = await request(app).get(`/api/transaction-rows/${first}/picker?field=bucket`).expect(200);
      buckets = [...new JSDOM(picker.text).window.document.querySelectorAll("select option")]
        .filter((o) => o.value)
        .map((o) => ({ id: Number(o.value), name: o.textContent.trim() }));
    });

    it("offers the category scope on the picker", async function () {
      const res = await request(app).get(`/api/transaction-rows/${first}/picker?field=bucket`).expect(200);
      const scope = new JSDOM(res.text).window.document.querySelector('[data-testid="txn-row-scope"]');

      expect(scope.querySelector('input[value="category"]').checked).to.equal(true);
      expect(scope.textContent).to.include("Every Hobby 2424 charge");
    });

    it("sets the category's bucket, every charge of it follows, and Undo puts it back", async function () {
      const before = (await bucketOf(second)).querySelector(".txn-row-value").textContent.trim();
      const res = await request(app)
        .patch(`/api/transaction-rows/${first}/category-bucket`)
        .send({ ruleCategoryId: buckets[1].id })
        .expect(200);

      expect(res.body.data).to.include({ category: "Hobby 2424", bucket: buckets[1].name, charges: 2 });
      for (const id of [first, second]) {
        const chip = await bucketOf(id);
        expect(chip.querySelector(".txn-row-value").textContent.trim()).to.equal(buckets[1].name);
        expect(chip.querySelector(".txn-row-override")).to.equal(null);
        expect(chip.querySelector(".txn-row-bucket-source")).to.equal(null);
      }

      await request(app)
        .post(`/api/transaction-rows/${first}/category-bucket/undo`)
        .send({ undo: res.body.data.undo })
        .expect(200);
      expect((await bucketOf(second)).querySelector(".txn-row-value").textContent.trim()).to.equal(before);
    });

    it("+ New Category's bucket: the default is assumed, a pick is the user's, none asked leaves it unset", async function () {
      const defaultNote = async (category) => {
        const id = await addTransaction(`Shop for ${category}`, category);
        const res = await request(app).get(`/api/transaction-rows/${id}/picker?field=bucket`).expect(200);
        return new JSDOM(res.text).window.document.querySelector('[data-testid="txn-row-bucket-default"]').textContent.trim();
      };
      await request(app).post("/api/categories/quick").send({ name: "Kiln 2424", bucket: "default" }).expect(200);
      await request(app).post("/api/categories/quick").send({ name: "Glaze 2424", bucket: buckets[0].id }).expect(200);
      await request(app).post("/api/categories/quick").send({ name: "Bare 2424" }).expect(200);
      await request(app).post("/api/categories/quick").send({ name: "Bad 2424", bucket: "x" }).expect(400);

      expect(await defaultNote("Kiln 2424")).to.equal("Kiln 2424' bucket: Wants · assumed");
      expect(await defaultNote("Glaze 2424")).to.equal(`Glaze 2424' bucket: ${buckets[0].name}`);
      expect(await defaultNote("Bare 2424")).to.equal("Bare 2424 has no bucket yet");
    });

    it("refuses a bucket that isn't a number, and an undo for another charge", async function () {
      await request(app).patch(`/api/transaction-rows/${first}/category-bucket`).send({ ruleCategoryId: "x" }).expect(400);
      await request(app)
        .post(`/api/transaction-rows/${first}/category-bucket/undo`)
        .send({ undo: { categoryId: 1, mapping: null, transactionId: second, overrideId: null } })
        .expect(400);
    });
  });

  it("names a reviewed row's bucket in the Reviewed list (#2128)", async function () {
    const pickerRes = await request(app).get(`/api/transaction-rows/${reviewedId}/picker?field=bucket`).expect(200);
    const option = new JSDOM(pickerRes.text).window.document.querySelectorAll("select option")[1];
    await request(app)
      .patch(`/api/transactions/${reviewedId}/budget-category`)
      .send({ ruleCategoryId: Number(option.value) })
      .expect(200);

    const res = await request(app).get(`/api/needs-review/${MONTH}/reviewed`).expect(200);
    const row = doc(res.text).querySelector(`[data-transaction-id="${reviewedId}"]`);
    expect(row.querySelector('[data-fact="bucket"] .txn-row-value').textContent.trim()).to.equal(
      option.textContent.trim(),
    );
  });

  it("shows a new category after it is saved", async function () {
    await request(app).patch(`/api/transactions/${reviewedId}/category`).send({ category: "Groceries" }).expect(200);
    const res = await request(app)
      .get(`/api/transaction-rows/${reviewedId}?surface=reviewed&month=${MONTH}`)
      .expect(200);

    expect(doc(res.text).querySelector('[data-fact="category"] .txn-row-value').textContent).to.equal("Groceries");
  });

  it("answers 404 for a transaction that isn't on that list", async function () {
    await request(app).get(`/api/transaction-rows/${openId}?surface=reviewed&month=${MONTH}`).expect(404);
  });

  it("rejects an unknown surface or a malformed month", async function () {
    await request(app).get(`/api/transaction-rows/${reviewedId}?surface=elsewhere&month=${MONTH}`).expect(400);
    await request(app).get(`/api/transaction-rows/${reviewedId}?surface=reviewed&month=2026-13x`).expect(400);
  });

  it("serves the category picker with the current value chosen and a visible label", async function () {
    const res = await request(app).get(`/api/transaction-rows/${reviewedId}/picker?field=category`).expect(200);
    const picker = new JSDOM(res.text).window.document.querySelector('[data-testid="txn-row-picker"]');
    const select = picker.querySelector("select");

    expect(picker.dataset.field).to.equal("category");
    expect(picker.querySelector(`label[for="${select.id}"]`).textContent.trim()).to.equal("Category");
    expect(select.value).to.equal("Groceries");
    expect(picker.querySelector('[data-testid="txn-row-save"]').textContent.trim()).to.equal("Save");
    expect(picker.querySelector('[data-testid="txn-row-cancel"]').textContent.trim()).to.equal("Cancel");
    expect(res.text).to.not.match(/\son[a-z]+=/);
  });

  it("refuses a picker for a field rows can't edit here", async function () {
    await request(app).get(`/api/transaction-rows/${reviewedId}/picker?field=amount`).expect(400);
  });

  it("answers 404 for a picker on a transaction that doesn't exist", async function () {
    await request(app).get(`/api/transaction-rows/999999/picker?field=category`).expect(404);
  });
});
