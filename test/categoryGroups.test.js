const { expect } = require("chai");
const { categoryRows, groupCategories, countShows } = require("../dist/services/categoryGroups");

// #2477: the Categories page lists the tree as groups, one compact row per category.
describe("Categories page groups (#2477)", () => {
  const cat = (id, name, parentId, path, extra = {}) => ({
    id,
    name,
    parent_id: parentId,
    sort_order: 0,
    path,
    depth: path.split(" > ").length - 1,
    charges: 0,
    lastCharge: null,
    effectiveBucket: { kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null },
    ...extra,
  });
  const needs = { kind: "bucket", name: "Needs", assumed: false, inheritedFrom: null };
  const categories = [
    cat(1, "Expense", null, "Expense"),
    cat(2, "Food", 1, "Expense > Food", { effectiveBucket: { kind: "mixed" }, charges: 2, lastCharge: "2026-12-01" }),
    cat(3, "Groceries", 2, "Expense > Food > Groceries", { effectiveBucket: needs, charges: 17, lastCharge: "2026-12-09" }),
    cat(4, "Restaurants", 2, "Expense > Food > Restaurants", { charges: 14, lastCharge: "2026-12-11" }),
    cat(5, "Bakery", 2, "Expense > Food > Bakery"),
    cat(6, "Insurance", 1, "Expense > Insurance", { effectiveBucket: needs, charges: 3, lastCharge: "2026-11-22" }),
    cat(7, "Income", null, "Income", { effectiveBucket: { kind: "income" } }),
    cat(8, "Paycheck", 7, "Income > Paycheck", { effectiveBucket: { kind: "income" }, charges: 7, lastCharge: "2026-12-01" }),
    cat(9, "Misc", null, "Misc", { charges: 1, lastCharge: "2026-10-01" }),
  ];
  const rule = (id, categoryId, pattern, extra = {}) => ({ id, category_id: categoryId, pattern, match_type: "contains", matches_now: 3, ...extra });
  const rows = categoryRows(categories, [rule(1, 4, "Taco Window"), rule(2, 4, "CORNER BISTRO", { match_type: "exact", matches_now: 7 })]);
  const byName = (name) => rows.find((row) => row.name === name);

  it("groups each parent's categories under its path, leaves at the top level last", () => {
    const groups = groupCategories(rows, { show: "all", q: "" });

    expect(groups.map((g) => g.title)).to.deep.equal(["Expense", "Expense › Food", "Income", "Top level"]);
    expect(groups[1].rows.map((r) => r.name)).to.deep.equal(["Bakery", "Groceries", "Restaurants"]);
    expect(groups[0].rows.map((r) => r.name)).to.deep.equal(["Insurance"]);
    expect(groups[3].rows.map((r) => r.name)).to.deep.equal(["Misc"]);
    expect(groups[3].parent).to.equal(null);
  });

  it("counts a group's categories in use and unused", () => {
    const food = groupCategories(rows, { show: "all", q: "" })[1];

    expect(food.inUse).to.equal(2);
    expect(food.unused).to.equal(1);
  });

  it("words a mixed parent's own charges as the assumed fallback", () => {
    expect(byName("Food").bucket).to.deep.equal({ kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null });
  });

  it("marks an income group so it reads not counted in the ratio", () => {
    const groups = groupCategories(rows, { show: "all", q: "" });

    expect(groups.find((g) => g.title === "Income").income).to.equal(true);
    expect(groups.find((g) => g.title === "Expense › Food").income).to.equal(false);
  });

  it("In use keeps the used rows, and a group whose only match is its parent's own charges", () => {
    const groups = groupCategories(rows, { show: "in-use", q: "" });

    expect(groups.find((g) => g.title === "Expense › Food").rows.map((r) => r.name)).to.deep.equal(["Groceries", "Restaurants"]);
    expect(groups.map((g) => g.title)).to.include("Top level");
  });

  it("Unused keeps only the categories with no charges", () => {
    const names = groupCategories(rows, { show: "unused", q: "" }).flatMap((g) => g.rows.map((r) => r.name));

    expect(names).to.deep.equal(["Bakery"]);
  });

  it("Assumed bucket keeps the categories whose bucket is fi-fore's guess", () => {
    const names = groupCategories(rows, { show: "assumed", q: "" }).flatMap((g) => g.rows.map((r) => r.name));

    expect(names).to.have.members(["Bakery", "Restaurants", "Misc"]);
  });

  it("search matches the path, so a parent's name finds its children", () => {
    const groups = groupCategories(rows, { show: "all", q: "food" });

    expect(groups.map((g) => g.title)).to.deep.equal(["Expense › Food"]);
    expect(groups[0].rows).to.have.length(3);
  });

  it("carries the merchant a Make a rule would file on its category's row (#2480)", () => {
    const suggested = categoryRows(categories, [], new Map([[4, { pattern: "CORNER BISTRO", charges: 7 }]]));

    expect(suggested.find((r) => r.name === "Restaurants").ruleSuggestion).to.deep.equal({ pattern: "CORNER BISTRO", charges: 7 });
    expect(suggested.find((r) => r.name === "Groceries").ruleSuggestion).to.equal(null);
    expect(groupCategories(suggested, { show: "to-sort", q: "" })).to.deep.equal([]);
  });

  it("counts every Show chip over all categories, parents included", () => {
    expect(countShows(rows)).to.deep.equal({ "to-sort": 0, "in-use": 6, "with-rules": 1, assumed: 5, unused: 3, all: 9 });
  });

  // #2478: a used category points to Merge into…; one fi-fore needs can't go at all.
  it("says why Delete is off and that a used one merges instead: required, charges, categories under it, rules", () => {
    expect(byName("Expense").deleteBlocked).to.equal("fi-fore needs this category");
    expect(byName("Expense").required).to.equal(true);
    expect(byName("Groceries").deleteBlocked).to.equal("Has 17 charges. Merge it instead.");
    expect(byName("Groceries").required).to.equal(false);
    expect(byName("Restaurants").deleteBlocked).to.equal("Has 14 charges. Merge it instead.");
    expect(byName("Bakery").deleteBlocked).to.equal(null);
    expect(categoryRows([cat(20, "Pets", null, "Pets"), cat(21, "Vet", 20, "Pets > Vet")], []).find((r) => r.name === "Pets").deleteBlocked).to.equal("Has 1 category under it. Merge it instead.");
    expect(categoryRows([cat(40, "Toys", null, "Toys", { charges: 0, heldCharges: 2 })], [])[0].deleteBlocked).to.equal("2 charges a rule moved could come back. Merge it instead.");
    expect(categoryRows([cat(30, "Gym", null, "Gym")], [rule(5, 30, "GYM"), rule(6, 30, "FIT")])[0].deleteBlocked).to.equal("2 rules file into it. Merge it instead.");
  });

  // #2521: a plan item names its category, so Delete stays off while one does.
  it("says Delete is off while plan items use the category", () => {
    const one = categoryRows([cat(40, "Rent", null, "Rent", { planItems: 1 })], [])[0];
    const many = categoryRows([cat(41, "Dues", null, "Dues", { planItems: 3 })], [])[0];
    expect(one.deleteBlocked).to.equal("Used by 1 plan item. Merge it instead.");
    expect(many.deleteBlocked).to.equal("Used by 3 plan items. Merge it instead.");
  });

  // #2479: a rule shows on the category it files into.
  it("lists the rules that file into a category, in pattern order, with what each matches now", () => {
    expect(byName("Restaurants").ruleLines).to.deep.equal([
      { id: 2, pattern: "CORNER BISTRO", matchType: "exact", matchesNow: 7 },
      { id: 1, pattern: "Taco Window", matchType: "contains", matchesNow: 3 },
    ]);
    expect(byName("Groceries").ruleLines).to.deep.equal([]);
  });

  it("With rules keeps the categories a rule files into", () => {
    const names = groupCategories(rows, { show: "with-rules", q: "" }).flatMap((g) => g.rows.map((r) => r.name));

    expect(names).to.deep.equal(["Restaurants"]);
  });

  it("search finds a category by its rule's pattern", () => {
    const names = groupCategories(rows, { show: "all", q: "taco" }).flatMap((g) => g.rows.map((r) => r.name));

    expect(names).to.deep.equal(["Restaurants"]);
  });

  it("offers a rule on every category but Uncategorized", () => {
    const [plain, none] = categoryRows([cat(50, "Gifts", null, "Gifts"), cat(51, "Uncategorized", null, "Uncategorized")], []);
    expect(plain.ruleTarget).to.equal(true);
    expect(none.ruleTarget).to.equal(false);
  });
});
