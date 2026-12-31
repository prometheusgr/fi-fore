/**
 * Issue #931: STARTER_CHANGES lists every difference between the flat 0.9.1
 * starter list and STARTER_TREE, so an edit to the tree without a change entry fails here.
 */
const { expect } = require("chai");
const {
  STARTER_CHANGES,
  STARTER_DEFAULTS_VERSION,
  STARTER_NEW_PARENTS,
  starterCategories,
} = require("../dist/services/defaultCategoryBuckets");
const { V1_SPENDING } = require("./helpers/starterV1");

// name (lower-cased) -> { name, parent }; the same ignore-case uniqueness the categories table enforces.
function replay(changes) {
  const rows = new Map(V1_SPENDING.map((name) => [name.toLowerCase(), { name, parent: null }]));
  const ensureParent = (parent) => {
    if (!rows.has(parent.toLowerCase())) rows.set(parent.toLowerCase(), { name: parent, parent: null });
  };
  for (const change of changes) {
    if (change.parent !== null) ensureParent(change.parent);
    if (change.kind === "add") {
      rows.set(change.name.toLowerCase(), { name: change.name, parent: change.parent });
    } else if (change.kind === "move") {
      rows.get(change.name.toLowerCase()).parent = change.parent;
    } else {
      rows.delete(change.from.toLowerCase());
      // A rename onto an existing name is a merge the offer never performs; the replay drops the source.
      rows.set(change.to.toLowerCase(), { name: change.to, parent: change.parent });
    }
  }
  return [...rows.values()];
}

const byName = (a, b) => a.name.localeCompare(b.name);

describe("Starter defaults changes (#931)", () => {
  it("is version 2, the first change after the flat 0.9.1 list", () => {
    expect(STARTER_DEFAULTS_VERSION).to.equal(2);
  });

  it("replayed over the frozen v1 list equals STARTER_TREE", () => {
    const tree = starterCategories().map(({ name, parent }) => ({ name, parent }));
    expect(replay(STARTER_CHANGES).sort(byName)).to.deep.equal(tree.sort(byName));
  });

  it("names the two renames the owner decided", () => {
    const renames = STARTER_CHANGES.filter((change) => change.kind === "rename");
    expect(renames).to.deep.include({ version: 2, kind: "rename", from: "Mortgages", to: "Home Mortgage", parent: "Home" });
    expect(renames).to.deep.include({
      version: 2,
      kind: "rename",
      from: "Healthcare/Medical",
      to: "Medical Care",
      parent: "Medical",
    });
  });

  it("fails when the tree gains a category without a change entry", () => {
    const withoutHoa = STARTER_CHANGES.filter((change) => change.name !== "HOA");
    const tree = starterCategories().map(({ name, parent }) => ({ name, parent }));
    expect(replay(withoutHoa).sort(byName)).to.not.deep.equal(tree.sort(byName));
  });

  it("lists as new exactly the tree parents the frozen v1 list did not have (#933)", () => {
    const v1 = new Set(V1_SPENDING.map((name) => name.toLowerCase()));
    const parents = new Set(starterCategories().filter(({ parent }) => parent).map(({ parent }) => parent));
    const introduced = [...parents].filter((name) => !v1.has(name.toLowerCase()));
    expect([...STARTER_NEW_PARENTS[STARTER_DEFAULTS_VERSION]].sort()).to.deep.equal(introduced.sort());
  });
});
