const { expect } = require("chai");
const { walkCategoryTree } = require("../../dist/views/components/CategoryTree");

const node = (id, name, children = []) => ({ id, name, children });
const tree = [
  node(1, "Income", [node(2, "Salary"), node(3, "Bonus")]),
  node(4, "Expense", [node(5, "Rent")]),
];

function walk(totalOf) {
  const visited = [];
  walkCategoryTree(tree, totalOf, (n) => visited.push(n));
  return visited;
}

describe("walkCategoryTree", () => {
  it("visits parents before their children, depth first", () => {
    const names = walk(() => 1).map((n) => n.category.name);
    expect(names).to.deep.equal(["Income", "Salary", "Bonus", "Expense", "Rent"]);
  });

  it("skips a category whose total, including children, is zero", () => {
    const totals = { Income: 5, Salary: 5, Bonus: 0, Expense: 0, Rent: 0 };
    const names = walk((c) => totals[c.name]).map((n) => n.category.name);
    expect(names).to.deep.equal(["Income", "Salary"]);
  });

  it("describes each node for the row it renders", () => {
    const [income, salary] = walk(() => 1);
    expect(income).to.include({
      depth: 0, categoryId: "cat-1", isParent: true, isChild: false, parentAttr: "",
    });
    expect(salary).to.include({
      depth: 1, categoryId: "cat-2", isParent: false, isChild: true,
      parentAttr: 'data-parent-id="cat-1"',
    });
  });
});
