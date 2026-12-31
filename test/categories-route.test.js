/**
 * #2477: Categories is the one place a category's bucket is set (#340), and its rows rename, move and
 * delete an unused category with Undo, each through one JSON route.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const { JSDOM } = require("jsdom");

describe("Categories routes (#2477)", function () {
  this.timeout(15000);

  const sandbox = path.join(process.cwd(), "test", "data", `categories-route-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app;
  let previousTestDbPath;
  let needs;

  const doc = (html) => new JSDOM(html).window.document;
  const list = async () => (await request(app).get("/api/categories/list").expect(200)).body.data;
  const idOf = async (name) => (await list()).find((c) => c.name === name)?.id;
  const create = async (name, parentId = null) =>
    (await request(app).post("/api/categories/quick").send({ name, parentId }).expect(200)).body.categoryId;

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
    await create("Gardening", await idOf("Expense"));
    const picker = doc((await request(app).get(`/api/categories/${await idOf("Gardening")}/picker?field=bucket`).expect(200)).text);
    needs = Number([...picker.querySelectorAll("option")].find((o) => o.textContent === "Needs").value);
    await request(app)
      .post("/api/transactions")
      .send({ date: "2026-12-09", account: "Checking", description: "VONS", amount: -18, category: "Gardening" })
      .expect(201);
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

  it("serves the page on In use, with the answer card and compact rows", async () => {
    const res = await request(app).get("/api/categories").expect(200);
    const page = doc(res.text);

    expect(page.querySelector('[data-testid="categories-answer-head"]').textContent).to.equal("1 category in use.");
    expect(page.querySelector('[data-show="in-use"]').getAttribute("aria-pressed")).to.equal("true");
    const names = [...page.querySelectorAll('[data-testid="category-row"] [data-testid="category-name"]')].map((n) => n.textContent);
    expect(names).to.deep.equal(["Gardening"]);
    expect(page.querySelector('[data-testid="category-row"] [data-testid="category-charges"]').getAttribute("href")).to.equal("/api/transactions?categoryLeaf=Gardening");
    expect(res.text).to.not.include("confirm(");
  });

  it("names the category whose bucket picker opens, from the Transactions link (#1308)", async () => {
    const res = await request(app).get("/api/categories?show=all&bucketFor=Gardening").expect(200);
    expect(doc(res.text).querySelector('[data-testid="categories-page"]').dataset.openBucket).to.equal(String(await idOf("Gardening")));
  });

  it("sets a category's bucket through one endpoint, and its Undo writes the previous one back", async () => {
    const id = await idOf("Gardening");
    const res = await request(app).put(`/api/categories/${id}/bucket`).send({ ruleCategoryId: needs }).expect(200);

    expect(res.body.data).to.include({ category: "Gardening", bucket: "Needs", charges: 1 });
    const previous = res.body.data.previous;
    await request(app)
      .put(`/api/categories/${id}/bucket`)
      .send({ ruleCategoryId: previous ? previous.ruleCategoryId : null, assumed: previous ? previous.assumed : false })
      .expect(200);
  });

  it("refuses a bucket id that isn't a number", async () => {
    const id = await idOf("Gardening");
    await request(app).put(`/api/categories/${id}/bucket`).send({ ruleCategoryId: "Needs" }).expect(400);
  });

  it("serves a row's bucket, move and rename pickers", async () => {
    const id = await idOf("Gardening");
    const bucket = doc((await request(app).get(`/api/categories/${id}/picker?field=bucket`).expect(200)).text);
    expect([...bucket.querySelectorAll("option")].map((o) => o.textContent)).to.include("Needs");

    const move = doc((await request(app).get(`/api/categories/${id}/picker?field=move`).expect(200)).text);
    const parents = [...move.querySelectorAll("option")].map((o) => o.textContent.trim());
    expect(parents).to.include("Expense");
    expect(parents).to.not.include("Gardening");

    const rename = doc((await request(app).get(`/api/categories/${id}/picker?field=rename`).expect(200)).text);
    expect(rename.querySelector("input").value).to.equal("Gardening");

    await request(app).get(`/api/categories/${id}/picker?field=colour`).expect(400);
  });

  // #2479: a rule is added and edited on the category it files into.
  it("serves a rule picker: empty to add, the rule with its evidence to edit, and refuses another category's rule", async () => {
    const id = await idOf("Gardening");
    const add = doc((await request(app).get(`/api/categories/${id}/picker?field=rule`).expect(200)).text);
    expect(add.querySelector('[data-testid="category-rule-pattern"]').value).to.equal("");
    expect(add.querySelector('[data-testid="category-rule-files-into"]').textContent).to.include("Files into Gardening");

    const saved = await request(app).post("/api/category-rules").send({ pattern: "VONS", categoryId: id }).expect(201);
    const ruleId = saved.body.data.ruleId;
    const edit = doc((await request(app).get(`/api/categories/${id}/picker?field=rule&ruleId=${ruleId}`).expect(200)).text);
    await request(app).delete(`/api/category-rules/${ruleId}`).expect(200);
    expect(edit.querySelector('[data-testid="category-rule-pattern"]').value).to.equal("VONS");
    // The seeded VONS charge was set by hand, so the rule leaves it alone.
    expect(edit.querySelector('[data-testid="category-rule-evidence"]').textContent).to.equal("Matches no charges now. New imports that match file here.");
    expect(edit.querySelector('[data-testid="category-rule-category"] option[selected]').textContent.trim()).to.equal("Gardening");

    const other = await idOf("Expense");
    await request(app).get(`/api/categories/${other}/picker?field=rule&ruleId=${ruleId}`).expect(404);
  });

  it("lists a category's rule on its row and under With rules", async () => {
    const id = await idOf("Gardening");
    const saved = await request(app).post("/api/category-rules").send({ pattern: "VONS", categoryId: id }).expect(201);

    const page = doc((await request(app).get("/api/categories?show=with-rules").expect(200)).text);
    const row = page.querySelector('[data-testid="category-row"][data-category-name="Gardening"]');
    expect(row.querySelector('[data-testid="category-rule-line"]').textContent).to.include("Rule: contains VONS");
    expect(page.querySelector('[data-testid="categories-show"] [aria-pressed="true"]').textContent).to.match(/^With rules/);
    await request(app).delete(`/api/category-rules/${saved.body.data.ruleId}`).expect(200);
  });

  it("renames and moves a category, and refuses a move under its own child", async () => {
    const parent = await create("Crafts Club", await idOf("Expense"));
    const child = await create("Knit Kit", parent);

    await request(app).post(`/api/categories/${child}/rename`).send({ name: "Yarn Stash" }).expect(200);
    expect(await idOf("Yarn Stash")).to.equal(child);

    await request(app).post(`/api/categories/${child}/move`).send({ parentId: null }).expect(200);
    expect((await list()).find((c) => c.id === child).parent_id).to.equal(null);

    await request(app).post(`/api/categories/${child}/move`).send({ parentId: parent }).expect(200);
    await request(app).post(`/api/categories/${parent}/move`).send({ parentId: child }).expect(400);
    await request(app).post(`/api/categories/${child}/rename`).send({ name: "gardening" }).expect(409);
  });

  it("answers 404 for renaming or moving a category that doesn't exist", async () => {
    await request(app).post("/api/categories/999999/rename").send({ name: "Pottery Wheel" }).expect(404);
    await request(app).post("/api/categories/999999/move").send({ parentId: null }).expect(404);
  });

  it("deletes an unused category and restores it with Undo", async () => {
    const id = await create("Clay Studio", await idOf("Expense"));
    const res = await request(app).delete(`/api/categories/${id}`).expect(200);
    expect(await idOf("Clay Studio")).to.equal(undefined);

    await request(app).post("/api/categories/restore").send(res.body.data.deleted).expect(200);
    expect(await idOf("Clay Studio")).to.be.a("number");
  });

  it("refuses to delete a category in use, saying why", async () => {
    const res = await request(app).delete(`/api/categories/${await idOf("Gardening")}`).expect(409);
    expect(res.body.error.message).to.include("1 transaction(s)");
  });

  it("refuses a restore with no name", async () => {
    await request(app).post("/api/categories/restore").send({ name: "", parentId: null, sortOrder: 0, mapping: null }).expect(400);
  });

  describe("Merge into… (#2478)", () => {
    it("serves the merge picker without the category or anything under it, saying what moves", async () => {
      const parent = await create("Seed Swap", await idOf("Expense"));
      await create("Bulbs", parent);
      const picker = doc((await request(app).get(`/api/categories/${parent}/picker?field=merge`).expect(200)).text);
      const targets = [...picker.querySelectorAll("option")].map((o) => o.textContent.trim());
      expect(targets).to.include("Gardening");
      expect(targets).to.not.include("Seed Swap");
      expect(targets).to.not.include("Bulbs");
      expect(picker.querySelector('[data-testid="category-merge-moves"]').textContent).to.equal("Nothing is filed on Seed Swap, so it just goes.");
      expect(picker.querySelector('[data-testid="category-merge-children"] legend').textContent).to.equal("Its 1 category under it go");
    });

    it("merges a used category into another and its Undo puts the charge back", async () => {
      const lawn = await create("Lawn Care", await idOf("Expense"));
      await request(app)
        .post("/api/transactions")
        .send({ date: "2026-12-10", account: "Checking", description: "MOW CO", amount: -30, category: "Lawn Care" })
        .expect(201);

      const res = await request(app).post(`/api/categories/${lawn}/merge`).send({ targetId: await idOf("Gardening"), children: "target" }).expect(200);
      expect(res.body.data.counts).to.deep.equal({ charges: 1, planItems: 0, rules: 0, children: 0 });
      expect(res.body.data.targetName).to.equal("Gardening");
      expect(await idOf("Lawn Care")).to.equal(undefined);

      const undone = await request(app).post("/api/categories/merge/undo").send(res.body.data.undo).expect(200);
      expect(await idOf("Lawn Care")).to.equal(undone.body.data.id);
      const charges = doc((await request(app).get("/api/categories?show=all").expect(200)).text);
      const row = [...charges.querySelectorAll('[data-testid="category-row"]')].find((r) => r.dataset.categoryName === "Lawn Care");
      expect(row.querySelector('[data-testid="category-charges"]').textContent).to.match(/^1 charge/);
    });

    it("refuses a bad target, a bad children choice, a target under it, and a missing category", async () => {
      const parent = await create("Herb Bed", await idOf("Expense"));
      const child = await create("Basil Pots", parent);
      await request(app).post(`/api/categories/${parent}/merge`).send({ children: "target" }).expect(400);
      await request(app).post(`/api/categories/${parent}/merge`).send({ targetId: await idOf("Gardening"), children: "sideways" }).expect(400);
      await request(app).post(`/api/categories/${parent}/merge`).send({ targetId: child, children: "target" }).expect(400);
      await request(app).post("/api/categories/999999/merge").send({ targetId: parent, children: "target" }).expect(404);
      expect(await idOf("Herb Bed")).to.equal(parent);
    });

    it("refuses an Undo whose row lists aren't ids", async () => {
      const body = { category: { name: "Pond", parentId: null, sortOrder: 0, mapping: null }, targetId: await idOf("Gardening"), transactionIds: ["x"] };
      await request(app).post("/api/categories/merge/undo").send(body).expect(400);
      expect(await idOf("Pond")).to.equal(undefined);
    });
  });

  it("syncs categories from transactions as JSON, with no confirm()", async () => {
    const res = await request(app).post("/api/categories/sync").expect(200);
    expect(res.body.data.message).to.be.a("string");
  });

  describe("To sort (#2480)", () => {
    const charge = (description, date, amount = -39) =>
      request(app).post("/api/transactions").send({ date, account: "Checking", description, amount, category: "" }).expect(201);
    let ids;

    before(async () => {
      await charge("GYM MEMBERSHIP 0912", "2026-09-12");
      await charge("GYM MEMBERSHIP 1012", "2026-10-12");
      await charge("GYM MEMBERSHIP 1112", "2026-11-12");
      const page = doc((await request(app).get("/api/categories?show=to-sort").expect(200)).text);
      const row = [...page.querySelectorAll('[data-testid="to-sort-row"]')].find((r) => r.dataset.pattern.startsWith("GYM"));
      ids = JSON.parse(row.dataset.ids);
    });

    it("lists the merchant on To sort, scoped to the days a link gives", async () => {
      expect(ids).to.have.length(3);
      const scoped = doc((await request(app).get("/api/categories?show=to-sort&dateFrom=2026-11-01&dateTo=2026-11-30").expect(200)).text);
      const row = scoped.querySelector('[data-testid="to-sort-row"]');
      expect(JSON.parse(row.dataset.ids)).to.have.length(1);
    });

    it("files the merchant's charges and makes its rule, and one Undo takes both back", async () => {
      const gardening = await idOf("Gardening");
      const res = await request(app).post("/api/categories/to-sort").send({ categoryId: gardening, ids, pattern: "GYM MEMBERSHIP" }).expect(200);
      expect(res.body.data.filed).to.equal(3);
      expect(res.body.data.undo.ruleId).to.be.a("number");
      const after = doc((await request(app).get("/api/categories?show=to-sort").expect(200)).text);
      expect(after.querySelector('[data-pattern^="GYM"]')).to.equal(null);
      expect((await request(app).get("/api/categories?show=with-rules").expect(200)).text).to.include("GYM MEMBERSHIP");
      await request(app).post("/api/categories/to-sort/undo").send({ categoryId: gardening, undo: res.body.data.undo }).expect(200);
      const back = doc((await request(app).get("/api/categories?show=to-sort").expect(200)).text);
      expect(back.querySelector('[data-pattern^="GYM"]')).to.not.equal(null);
      const withRules = (await request(app).get("/api/categories?show=with-rules").expect(200)).text;
      expect(withRules).to.not.include("GYM MEMBERSHIP");
    });

    it("sends the old merchant list to To sort, with its days", async () => {
      const res = await request(app).get("/api/transactions?category=__no_category__&viewMode=merchants&dateFrom=2026-11-01&dateTo=2026-11-30").expect(302);
      expect(res.headers.location).to.equal("/api/categories?show=to-sort&dateFrom=2026-11-01&dateTo=2026-11-30");
      const all = await request(app).get("/api/transactions?category=__no_category__&viewMode=merchants").expect(302);
      expect(all.headers.location).to.equal("/api/categories?show=to-sort");
    });

    it("refuses a request without a category or a list of ids", async () => {
      await request(app).post("/api/categories/to-sort").send({ ids }).expect(400);
      await request(app).post("/api/categories/to-sort").send({ categoryId: 1, ids: "1,2" }).expect(400);
      await request(app).post("/api/categories/to-sort").send({ categoryId: 1, ids, pattern: 7 }).expect(400);
      await request(app).post("/api/categories/to-sort/undo").send({ categoryId: 1, undo: { ruleId: "x", charges: [] } }).expect(400);
    });
  });

  it("leaves Budget Rules' mapping routes gone (#340)", async () => {
    await request(app).post("/budget-rules/mappings").send({ categoryId: 1, ruleCategoryId: needs }).expect(404);
  });
});
