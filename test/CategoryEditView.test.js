/** #2477: Categories opens on what's in use: an answer card, one bar, Show chips and compact rows in groups */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateCategoryEditView } = require("../dist/views/CategoryEditView");
const { renderCategoryRow, renderCategoryGroup, renderCategoryPicker } = require("../dist/views/components/CategoryRow");

const doc = (html) => new JSDOM(html).window.document;

const row = (overrides = {}) => ({
  id: 3,
  name: "Groceries",
  path: "Expense > Food > Groceries",
  parentId: 2,
  charges: 17,
  lastCharge: "2026-12-09",
  bucket: { kind: "bucket", name: "Needs", assumed: false, inheritedFrom: null },
  rules: 0,
  ruleLines: [],
  ruleTarget: true,
  children: 0,
  deleteBlocked: "Has 17 charges. Merge it instead.",
  required: false,
  ...overrides,
});

const pageData = (overrides = {}) => ({
  answer: { inUse: 16, unused: 33, rules: 6, ruleCharges: 43, merchants: 2 },
  show: "in-use",
  q: "",
  counts: { "to-sort": 2, "in-use": 16, "with-rules": 6, assumed: 5, unused: 33, all: 49 },
  groups: [
    {
      key: "2",
      title: "Expense › Food",
      parent: row({ id: 2, name: "Food", path: "Expense > Food", parentId: 1, charges: 0, children: 3, bucket: { kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null } }),
      income: false,
      rows: [row()],
      inUse: 1,
      unused: 0,
    },
  ],
  buckets: [{ id: 1, name: "Needs" }, { id: 2, name: "Wants" }],
  categories: [],
  tree: [],
  toSort: { groups: [], scope: null },
  fileTargets: [],
  ...overrides,
});

describe("Categories page (#2477)", () => {
  const page = () => doc(generateCategoryEditView(pageData()));

  it("answers which categories are in use, in the card's own words", () => {
    const d = page();
    expect(d.querySelector('[data-testid="categories-answer-head"]').textContent).to.equal("16 categories in use. Rules file 43 charges for you.");
    const facts = [...d.querySelectorAll(".categories-answer-facts li")].map((li) => li.textContent);
    expect(facts).to.deep.equal(["6 rules", "2 merchants still need a category", "33 categories never used"]);
  });

  it("has one primary, + New category, and a ⋯ with Sync, Starter categories and Bucket targets", () => {
    const d = page();
    expect([...d.querySelectorAll(".categories-bar .btn-primary")].map((b) => b.textContent.trim())).to.deep.equal(["+ New category"]);
    const items = [...d.querySelectorAll('.categories-bar [role="menuitem"]')].map((i) => i.textContent.trim());
    expect(items[0]).to.equal("Sync from transactions");
    expect(items[1]).to.match(/^Starter categories/);
    expect(items[2]).to.equal("Bucket targets");
  });

  it("says why Starter categories is off when there's nothing to offer", () => {
    const item = page().querySelector('[data-testid="categories-starter"]');
    expect(item.getAttribute("aria-disabled")).to.equal("true");
    expect(item.querySelector('[data-testid="categories-starter-disabled-reason"]').textContent).to.equal("Nothing new to offer");
  });

  it("presses the In use chip by default and counts each Show", () => {
    const chips = [...page().querySelectorAll('[data-testid="categories-show"] button')];
    expect(chips.map((c) => c.textContent.replace(/\s+/g, " ").trim())).to.deep.equal(["To sort 2", "In use 16", "With rules 6", "Assumed bucket 5", "Unused 33", "All 49"]);
    expect(chips[1].getAttribute("aria-pressed")).to.equal("true");
  });

  it("points at the unused categories under In use", () => {
    const footer = page().querySelector('[data-testid="categories-unused-footer"]');
    expect(footer.textContent).to.include("33 categories never used.");
    expect(footer.querySelector("a").getAttribute("href")).to.equal("/api/categories?show=unused");
  });

  it("leaves out the purpose line, the count tiles, hand-built dialogs and confirm()", () => {
    const html = generateCategoryEditView(pageData());
    for (const gone of ['data-testid="purpose-line"', "stats-bar", "createModal", "editModal", "confirm(", "btn-delete", "btn-edit"]) {
      expect(html, gone).to.not.include(gone);
    }
  });

  it("titles the page Categories", () => {
    expect(generateCategoryEditView(pageData())).to.include("<title>Categories");
  });
});

describe("Category row (#2477)", () => {
  const one = (overrides) => doc(`<ul>${renderCategoryRow(row(overrides))}</ul>`).querySelector('[data-testid="category-row"]');

  it("reads icon, name, bucket with its pencil, and the charges link to Transactions", () => {
    const r = one();
    expect(r.querySelector('[data-testid="category-name"]').textContent).to.equal("Groceries");
    expect(r.querySelector('[data-testid="category-bucket"]').textContent).to.include("Needs");
    expect(r.querySelector('[data-testid="category-bucket-button"]').getAttribute("aria-label")).to.equal("Change the bucket of Groceries");
    const charges = r.querySelector('[data-testid="category-charges"]');
    expect(charges.textContent).to.equal("17 charges · last Dec 9 ›");
    expect(charges.getAttribute("href")).to.equal("/api/transactions?categoryLeaf=Groceries");
  });

  it("says an assumed or inherited bucket in the shared row's words", () => {
    expect(one({ bucket: { kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null } }).textContent).to.include("· assumed");
    expect(one({ bucket: { kind: "bucket", name: "Needs", assumed: false, inheritedFrom: "Food" } }).textContent).to.include("· from Food");
  });

  it("reads Not counted for income, with no pencil", () => {
    const r = one({ bucket: { kind: "income" } });
    expect(r.querySelector('[data-testid="category-bucket"]').textContent).to.equal("Not counted");
    expect(r.querySelector('[data-testid="category-bucket-button"]')).to.equal(null);
  });

  it("mutes an unused category and says it has no charges yet", () => {
    const r = one({ charges: 0, lastCharge: null, deleteBlocked: null });
    expect(r.classList.contains("is-unused")).to.equal(true);
    expect(r.querySelector('[data-testid="category-charges"]').textContent).to.equal("No charges yet");
  });

  it("keeps Delete in the ⋯ but off, with the reason as text", () => {
    const item = one().querySelector('[data-testid="category-delete"]');
    expect(item.getAttribute("aria-disabled")).to.equal("true");
    expect(item.querySelector('[data-testid="category-delete-disabled-reason"]').textContent).to.equal("Has 17 charges. Merge it instead.");
    expect(one({ deleteBlocked: null }).querySelector('[data-testid="category-delete"]').hasAttribute("aria-disabled")).to.equal(false);
  });

  it("names the actions under ⋯: Rename, Move under…, Merge into…, Add a rule, Delete", () => {
    const items = [...one().querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim());
    expect(items[0]).to.equal("Rename");
    expect(items[1]).to.equal("Move under…");
    expect(items[2]).to.equal("Merge into…");
    expect(items[3]).to.equal("Add a rule");
    expect(items[4]).to.match(/^Delete/);
  });

  // #2479: a rule shows on the category it files into, and is changed there.
  it("says each rule that files into it, with a pencil to change it", () => {
    const r = one({ rules: 2, ruleLines: [
      { id: 7, pattern: "Neighborhood Grocer", matchType: "contains", matchesNow: 4 },
      { id: 8, pattern: "VONS <b>", matchType: "exact", matchesNow: 1 },
    ] });
    const lines = [...r.querySelectorAll('[data-testid="category-rule-line"]')];
    expect(lines.map((l) => l.textContent.replace(/\s+/g, " ").trim())).to.deep.equal([
      "Rule: contains Neighborhood Grocer✏️",
      "Rule: exactly VONS <b>✏️",
    ]);
    const pencil = lines[0].querySelector('[data-action="category-rule-edit"]');
    expect(pencil.getAttribute("aria-label")).to.equal("Change the rule for Neighborhood Grocer");
    expect(pencil.dataset.ruleId).to.equal("7");
    expect(one().querySelector('[data-testid="category-rule-line"]')).to.equal(null);
  });

  it("offers no rule on Uncategorized", () => {
    const r = one({ name: "Uncategorized", ruleTarget: false });
    expect(r.querySelector('[data-testid="category-rule-add"]')).to.equal(null);
  });

  // #2478: fi-fore keeps Income and Expense, so they can't be merged away.
  it("offers no Merge into… on a category fi-fore needs", () => {
    const required = one({ name: "Expense", required: true, deleteBlocked: "fi-fore needs this category" });
    expect(required.querySelector('[data-testid="category-merge"]')).to.equal(null);
  });

  it("heads a group with what charges filed on the parent itself count as", () => {
    const group = doc(renderCategoryGroup(pageData().groups[0]));
    expect(group.querySelector("summary").textContent).to.include("Expense › Food");
    const parent = group.querySelector('[data-testid="category-parent-line"]');
    expect(parent.textContent).to.include("Charges filed under Food itself:");
    expect(parent.textContent).to.include("Wants");
    expect(parent.textContent).to.include("· assumed");
    expect(parent.querySelector('[data-testid="category-bucket-button"]')).to.not.equal(null);
  });

  it("says an income group isn't counted in the ratio", () => {
    const income = { ...pageData().groups[0], income: true, inUse: 3, unused: 0 };
    expect(doc(renderCategoryGroup(income)).querySelector(".category-group-counts").textContent).to.equal("3 in use · not counted in the ratio");
  });
});

describe("Category pickers (#2477)", () => {
  const category = { id: 3, name: "Groceries", path: "Expense > Groceries", parent_id: 1, depth: 1, sort_order: 0, ruleCategoryId: 1, assumed: false };

  it("offers the active rule's buckets with the category's own chosen", () => {
    const d = doc(renderCategoryPicker({ field: "bucket", category, buckets: [{ id: 1, name: "Needs" }, { id: 2, name: "Wants" }] }));
    const select = d.querySelector("select");
    expect(select.value).to.equal("1");
    expect([...select.options].map((o) => o.textContent)).to.deep.equal(["None of its own (counts as Wants, assumed)", "Needs", "Wants"]);
  });

  it("names the parent a cleared bucket follows", () => {
    const inherited = { ...category, ruleCategoryId: null, effectiveBucket: { kind: "bucket", name: "Needs", assumed: false, inheritedFrom: "Food" } };
    const d = doc(renderCategoryPicker({ field: "bucket", category: inherited, buckets: [] }));
    expect(d.querySelector("option").textContent).to.equal("Same as Food (Needs)");
  });

  it("starts Move on the current parent when that parent is nested", () => {
    const food = { id: 2, name: "Food", path: "Expense > Food", parent_id: 1, depth: 1, sort_order: 0, children: [] };
    const tree = [{ id: 1, name: "Expense", path: "Expense", parent_id: null, depth: 0, sort_order: 0, children: [food] }];
    const d = doc(renderCategoryPicker({ field: "move", category: { ...category, parent_id: 2 }, categories: tree }));
    expect(d.querySelector("select").selectedOptions[0].value).to.equal("2");
  });

  describe("Merge into… (#2478)", () => {
    const counts = { charges: 12, planItems: 1, rules: 1, children: 0 };
    const merge = (overrides = {}) => doc(renderCategoryPicker({ field: "merge", category, categories: [], counts, keepUnder: "Expense", ...overrides }));

    it("picks the target with the type-to-filter list, none chosen yet, and says what moves before saving", () => {
      const d = merge();
      const select = d.querySelector('[data-testid="category-picker-select"]');
      expect(select.dataset.searchable).to.equal("list");
      expect(select.value).to.equal("");
      expect(d.querySelector("label").textContent).to.equal("Merge Groceries into");
      expect(d.querySelector('[data-testid="category-merge-moves"]').textContent).to.equal("Moves 12 charges, 1 plan line and 1 rule there, then removes Groceries.");
      expect(d.querySelector('[data-testid="category-picker-save"]').textContent).to.equal("Merge");
      expect(d.querySelector('[data-testid="category-merge-children"]')).to.equal(null);
    });

    it("says an unused category just goes", () => {
      const d = merge({ counts: { charges: 0, planItems: 0, rules: 0, children: 0 } });
      expect(d.querySelector('[data-testid="category-merge-moves"]').textContent).to.equal("Nothing is filed on Groceries, so it just goes.");
    });

    it("asks where a parent's children go: under the target by default, or where they are", () => {
      const d = merge({ counts: { ...counts, children: 2 } });
      const group = d.querySelector('[data-testid="category-merge-children"]');
      expect(group.querySelector("legend").textContent).to.equal("Its 2 categories under it go");
      const choices = [...group.querySelectorAll('input[type="radio"]')];
      expect(choices.map((c) => c.value)).to.deep.equal(["target", "keep"]);
      expect(choices[0].checked).to.equal(true);
      expect(group.textContent).to.include("Under the category you pick");
      expect(group.textContent).to.include("Where Groceries is now, under Expense");
      const top = merge({ counts: { ...counts, children: 1 }, keepUnder: null });
      expect(top.querySelector('[data-testid="category-merge-children"]').textContent).to.include("At the top level, where Groceries is now");
    });
  });

  it("moves with the type-to-filter list and renames in place", () => {
    const move = doc(renderCategoryPicker({ field: "move", category, categories: [] }));
    expect(move.querySelector("select").dataset.searchable).to.equal("list");
    const rename = doc(renderCategoryPicker({ field: "rename", category }));
    expect(rename.querySelector("input").value).to.equal("Groceries");
  });

  describe("a rule, written on its category (#2479)", () => {
    const evidence = (overrides = {}) => ({
      matches: 7,
      descriptions: ["Corner Bistro"],
      otherDescriptions: 0,
      firstDate: "2026-09-05",
      lastDate: "2026-12-05",
      alreadyHere: 7,
      moves: [],
      handSet: 0,
      categoryName: "Restaurants",
      ...overrides,
    });
    const restaurants = { ...category, id: 4, name: "Restaurants", effectiveBucket: { kind: "bucket", name: "Wants", assumed: false, inheritedFrom: null } };
    const editor = (overrides = {}) => doc(renderCategoryPicker({ field: "rule", category: restaurants, rule: null, categories: [], evidence: null, ...overrides }));

    it("adds with an empty pattern, says where it files, and asks for text before it can count", () => {
      const d = editor();
      expect(d.querySelector("label").textContent).to.equal("Descriptions containing");
      expect(d.querySelector('[data-testid="category-rule-pattern"]').value).to.equal("");
      expect(d.querySelector('[data-testid="category-rule-evidence"]').textContent).to.equal("Type what the charges' descriptions contain.");
      expect(d.querySelector('[data-testid="category-rule-files-into"]').textContent).to.equal("Files into Restaurants · Wants");
      expect(d.querySelector('[data-testid="category-picker-save"]').textContent).to.equal("Save rule");
      expect(d.querySelector('[data-testid="category-rule-remove"]')).to.equal(null);
      expect(d.querySelector('[data-testid="category-rule-category"]')).to.equal(null);
    });

    it("edits with the rule's pattern, where it files, its evidence and Remove", () => {
      const rule = { id: 9, match_type: "contains", pattern: "Corner Bistro", category_id: 4, category_name: "Restaurants", created_at: "" };
      const d = editor({ rule, evidence: evidence(), categories: [restaurants] });
      expect(d.querySelector('[data-testid="category-rule-pattern"]').value).to.equal("Corner Bistro");
      expect(d.querySelector('[data-testid="category-rule-category"]').dataset.searchable).to.equal("list");
      expect(d.querySelector('[data-testid="category-rule-evidence"]').textContent).to.equal(
        "Matches 7 charges now, all Corner Bistro, Sep 5 to Dec 5. All 7 are already Restaurants, so nothing moves. New imports file here.",
      );
      expect(d.querySelector('[data-testid="category-rule-remove"]').textContent).to.equal("Remove rule");
      expect(d.querySelector('[data-testid="category-rule-move"]').hidden).to.equal(true);
    });

    it("names an exact rule's field for what it is", () => {
      const rule = { id: 9, match_type: "exact", pattern: "VONS", category_id: 4, category_name: "Restaurants", created_at: "" };
      expect(editor({ rule }).querySelector("label").textContent).to.equal("Exact description");
    });
  });
});

describe("To sort and Make a rule (#2480)", () => {
  const pageRow = row;
  const gym = { pattern: "Gym Membership", count: 3, ids: [4, 5, 6], amountLow: 39, amountHigh: 39, firstDate: "2026-09-12", lastDate: "2026-11-12" };
  const power = { pattern: "City Power", count: 2, ids: [8, 9], amountLow: 100.91, amountHigh: 118.87, firstDate: "2026-10-03", lastDate: "2026-11-03" };
  const sorting = (overrides = {}) => doc(generateCategoryEditView(pageData({ show: "to-sort", groups: [], toSort: { groups: [gym, power], scope: null }, ...overrides })));
  const words = (el) => el.textContent.replace(/\s+/g, " ").trim();

  it("says how many merchants and charges wait, and that paired transfers aren't among them", () => {
    const head = sorting().querySelector('[data-testid="to-sort-head"]');
    expect(words(head)).to.equal("To sort · 2 merchants · 5 charges · Paired transfers aren't counted here");
  });

  it("gives each merchant one row: its name, No category, its charges and days", () => {
    const rows = [...sorting().querySelectorAll('[data-testid="to-sort-row"]')];
    expect(rows.map((r) => r.querySelector('[data-testid="to-sort-name"]').textContent)).to.deep.equal(["Gym Membership", "City Power"]);
    expect(rows[0].querySelector(".badge-warning").textContent).to.equal("No category");
    expect(rows.map((r) => r.querySelector('[data-testid="to-sort-facts"]').textContent)).to.deep.equal([
      "3 charges · $39.00 each · Sep 12 to Nov 12",
      "2 charges · $100.91 to $118.87 · Oct 3 to Nov 3",
    ]);
    expect(JSON.parse(rows[0].dataset.ids)).to.deep.equal([4, 5, 6]);
    expect(rows[0].dataset.pattern).to.equal("Gym Membership");
  });

  it("offers Choose category as the row's one filled button, with Always ticked", () => {
    const row = sorting().querySelector('[data-testid="to-sort-row"]');
    const primary = [...row.querySelectorAll(".btn-primary")];
    expect(primary.map((b) => b.textContent.trim())).to.deep.equal(["Choose category"]);
    expect(primary[0].dataset.action).to.equal("to-sort-choose");
    const always = row.querySelector('[data-testid="to-sort-always"]');
    expect(always.checked).to.equal(true);
    expect(words(always.closest("label"))).to.equal("Always file Gym Membership here");
  });

  // #904: Always makes a rule, so the row says first what else it would file.
  it("says what else Always would file, before the pick", () => {
    const wide = { ...gym, otherMatches: 9, alsoMatches: ["GYM MEMBERSHIP PLUS", "<b>X</b>", "C", "D"], examples: ["GYM MEMBERSHIP PLUS 1"] };
    const row = sorting({ toSort: { groups: [wide], scope: null } }).querySelector('[data-testid="to-sort-row"]');
    expect(row.querySelector('[data-testid="uncategorized-merchant-breadth"]').textContent).to.equal("Also matches 9 other transactions, like “GYM MEMBERSHIP PLUS 1”.");
    expect(row.querySelector('[data-testid="uncategorized-merchant-overlap"]').textContent).to.equal("Review first: it also covers “GYM MEMBERSHIP PLUS”, “<b>X</b>”, “C” and 1 more.");
    const box = row.querySelector('[data-testid="to-sort-always"]');
    expect(box.getAttribute("aria-describedby")).to.equal(row.querySelector(".merchant-breadth").id);
    expect(sorting().querySelector('[data-testid="to-sort-row"] .merchant-breadth')).to.equal(null);
  });

  it("escapes a merchant's name everywhere it shows", () => {
    const evil = { ...gym, pattern: '<img src=x onerror=alert(1)> "q"' };
    const html = generateCategoryEditView(pageData({ show: "to-sort", groups: [], toSort: { groups: [evil], scope: null } }));
    expect(html).to.not.include("<img src=x");
    const row = doc(html).querySelector('[data-testid="to-sort-row"]');
    expect(row.dataset.pattern).to.equal(evil.pattern);
    expect(row.querySelector('[data-testid="to-sort-name"]').textContent).to.equal(evil.pattern);
    const made = renderCategoryRow({ ...pageRow(), ruleSuggestion: { pattern: evil.pattern, charges: 3 } });
    expect(made).to.not.include("<img src=x");
  });

  it("says one charge's amount and day plainly", () => {
    const once = { pattern: "Hardware Barn", count: 1, ids: [2], amountLow: 12.5, amountHigh: 12.5, firstDate: "2026-12-01", lastDate: "2026-12-01" };
    const facts = sorting({ toSort: { groups: [once], scope: null } }).querySelector('[data-testid="to-sort-facts"]');
    expect(facts.textContent).to.equal("1 charge · $12.50 · Dec 1");
  });

  it("files a charge with no description by hand only", () => {
    const blank = { pattern: "", count: 2, ids: [3, 7], amountLow: 5, amountHigh: 5, firstDate: "2026-12-01", lastDate: "2026-12-02" };
    const row = sorting({ toSort: { groups: [blank], scope: null } }).querySelector('[data-testid="to-sort-row"]');
    expect(row.querySelector('[data-testid="to-sort-name"]').textContent).to.equal("No description");
    expect(row.querySelector('[data-testid="to-sort-always"]')).to.equal(null);
  });

  it("holds one category picker for every row, without Uncategorized", () => {
    const targets = [{ id: 4, name: "Restaurants", path: "Expense > Restaurants", children: [] }];
    const template = sorting({ fileTargets: targets }).querySelector("#to-sort-picker");
    const select = template.content.querySelector('[data-testid="to-sort-category"]');
    expect(select.dataset.searchable).to.equal("list");
    expect([...select.options].map((o) => o.value)).to.include("4");
    expect(template.content.querySelector('[data-action="to-sort-save"]').textContent).to.equal("File them");
  });

  it("escapes HTML in the search query (#2769)", () => {
    const html = generateCategoryEditView(pageData({ q: '<img src=x onerror=alert(1)>', groups: [] }));
    expect(html).to.not.include("<img src=x");
    expect(html).to.include("&lt;img");
  });

  it("says when every charge has a category", () => {
    const d = sorting({ toSort: { groups: [], scope: null } });
    expect(d.querySelector('[data-testid="to-sort"]')).to.equal(null);
    expect(d.querySelector('[data-testid="categories-empty"]').textContent).to.equal("Nothing to sort. Every charge has a category.");
  });

  it("names the days a link scoped it to, with a way to every day", () => {
    const d = sorting({ toSort: { groups: [gym], scope: { from: "2026-12-01", to: "2026-12-31" } } });
    expect(d.querySelector('[data-testid="to-sort-scope"]').textContent).to.include("Dec 1 to Dec 31");
    expect(d.querySelector('[data-testid="to-sort-scope"] a').getAttribute("href")).to.equal("/api/categories?show=to-sort");
    expect(d.querySelector("#category-results").dataset.reloadUrl).to.equal("/api/categories?show=to-sort&dateFrom=2026-12-01&dateTo=2026-12-31");
  });

  it("sits on top of In use, above the categories", () => {
    const d = doc(generateCategoryEditView(pageData({ toSort: { groups: [gym], scope: null } })));
    const results = d.querySelector("#category-results");
    const sections = [...results.querySelectorAll('[data-testid="to-sort"], [data-testid="category-groups"]')].map((s) => s.dataset.testid);
    expect(sections).to.deep.equal(["to-sort", "category-groups"]);
  });

  it("offers Make a rule on a category a merchant always lands in, and only there", () => {
    const r = doc(`<ul>${renderCategoryRow(row({ ruleSuggestion: { pattern: "Corner Bistro", charges: 7 } }))}</ul>`);
    expect(r.querySelector('[data-testid="category-rule-suggestion"]').textContent).to.equal("Corner Bistro: 7 charges, always here, no rule yet");
    const make = r.querySelector('[data-testid="category-rule-make"]');
    expect(make.textContent.trim()).to.equal("Make a rule");
    expect(make.classList.contains("btn-primary")).to.equal(true);
    expect(make.dataset.pattern).to.equal("Corner Bistro");
    const plain = doc(`<ul>${renderCategoryRow(row())}</ul>`);
    expect(plain.querySelector('[data-testid="category-rule-make"]')).to.equal(null);
  });
});
