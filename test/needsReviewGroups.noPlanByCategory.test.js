const { expect } = require("chai");
const {
  groupNoPlanByCategory,
  GROUP_BUDGET_MIN_CHARGES,
} = require("../dist/services/needsReviewGroups");

let nextId = 1;
const txn = (category, description, amount = -10) => ({
  transaction_id: nextId++, date: "2026-12-10", account: "Card", description, amount, category, is_matched: false,
});
const node = (id, name, parent_id = null, children = []) => ({
  id, name, parent_id, sort_order: 0, path: name, depth: parent_id === null ? 0 : 1, children,
});
const TREE = [
  node(1, "Food", null, [node(2, "Groceries", 1), node(3, "Restaurants", 1)]),
  node(4, "Shopping"),
];

const names = (groups) => groups.map((g) => g.category);

describe("groupNoPlanByCategory: No plan item yet by category (#2557)", () => {
  it("splits charges by category, most charges first then the larger total, each charge once", () => {
    const charges = [
      txn("Shopping", "AMAZON", -5), txn("Shopping", "AMAZON", -5),
      txn("Restaurants", "CHIPOTLE", -50), txn("Restaurants", "CHIPOTLE", -50),
      txn("Groceries", "VONS"), txn("Groceries", "VONS"), txn("Groceries", "VONS"),
    ];
    const groups = groupNoPlanByCategory(charges, { categories: TREE });
    expect(names(groups)).to.deep.equal(["Groceries", "Restaurants", "Shopping"]);
    const listed = groups.flatMap((g) => g.transactions.map((t) => t.transaction_id));
    expect(listed).to.have.length(charges.length);
    expect(new Set(listed).size).to.equal(charges.length);
    expect(groups[1].total).to.equal(-100);
  });

  it("names the three most frequent merchants with their counts, store numbers trimmed, ties in listed order", () => {
    const charges = [
      txn("Groceries", "TRADER JOES"),
      ...Array.from({ length: 5 }, (_, i) => txn("Groceries", `VONS #212${i}`)),
      ...Array.from({ length: 3 }, () => txn("Groceries", "SMART & FINAL")),
      txn("Groceries", "SPROUTS"),
    ];
    const [groceries] = groupNoPlanByCategory(charges, { categories: TREE });
    expect(groceries.merchants).to.deep.equal([
      { name: "VONS", count: 5 },
      { name: "SMART & FINAL", count: 3 },
      { name: "TRADER JOES", count: 1 },
    ]);
  });

  it(`offers a budget for the category at ${GROUP_BUDGET_MIN_CHARGES} or more charges, not below`, () => {
    expect(GROUP_BUDGET_MIN_CHARGES).to.equal(3);
    const groups = groupNoPlanByCategory(
      [txn("Shopping", "A"), txn("Shopping", "B"), txn("Shopping", "C"), txn("Restaurants", "D"), txn("Restaurants", "E")],
      { categories: TREE },
    );
    expect(groups[0].budget).to.deep.equal({ category: "Shopping" });
    expect(groups[0].parentBudget).to.equal(undefined);
    expect(groups[1].budget).to.equal(undefined);
  });

  it("offers the parent's budget too, naming the subcategories it covers", () => {
    const [groceries] = groupNoPlanByCategory(
      [txn("Groceries", "VONS"), txn("Groceries", "VONS"), txn("Groceries", "VONS")],
      { categories: TREE },
    );
    expect(groceries.budget).to.deep.equal({ category: "Groceries" });
    expect(groceries.parentBudget).to.deep.equal({ category: "Food", subcategories: ["Groceries", "Restaurants"] });
  });

  it("offers no budget where one already covers the category or its parent", () => {
    const charges = [txn("Groceries", "VONS"), txn("Groceries", "VONS"), txn("Groceries", "VONS")];
    const own = groupNoPlanByCategory(charges, { categories: TREE, budgetedCategories: ["Groceries"] });
    expect(own[0].budget).to.equal(undefined);
    expect(own[0].parentBudget).to.equal(undefined);
    const parent = groupNoPlanByCategory(charges, { categories: TREE, budgetedCategories: ["Food"] });
    expect(parent[0].budget).to.equal(undefined);
    expect(parent[0].parentBudget).to.equal(undefined);
  });

  it("puts uncategorized charges in their own group last, with no budget", () => {
    const groups = groupNoPlanByCategory(
      [txn("Uncategorized", "X"), txn("", "Y"), txn("Uncategorized", "Z"), txn("Uncategorized", "W"), txn("Shopping", "A")],
      { categories: TREE },
    );
    expect(names(groups)).to.deep.equal(["Shopping", "Uncategorized"]);
    expect(groups[1].uncategorized).to.equal(true);
    expect(groups[1].transactions).to.have.length(4);
    expect(groups[1].budget).to.equal(undefined);
  });
});
