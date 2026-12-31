/** Categories take chart colors from eight fixed series slots by stable category order; the rest fold into Other (#1253). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const source = fs.readFileSync(path.join(__dirname, "../public/series-slots.js"), "utf8");

function loadSlots() {
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { runScripts: "outside-only" });
  dom.window.eval(source);
  return dom.window.SeriesSlots;
}

const ds = (categoryId, label, data) => ({ categoryId, label, data });
const order = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

describe("SeriesSlots (browser)", () => {
  it("gives a category the slot of its place in the category order, not its rank", () => {
    const { assign } = loadSlots();
    const all = assign([ds(12, "C", [9]), ds(10, "A", [1])], order);
    expect(all.map((d) => [d.label, d.color])).to.deep.equal([
      ["C", "var(--series-3)"],
      ["A", "var(--series-1)"],
    ]);
    const filtered = assign([ds(12, "C", [9])], order);
    expect(filtered[0].color).to.equal("var(--series-3)");
  });

  it("folds categories past the eighth slot into one Other series", () => {
    const { assign } = loadSlots();
    const result = assign(
      [ds(10, "A", [1, 1]), ds(18, "I", [2, 3]), ds(19, "J", [4, 5])],
      order,
    );
    expect(result).to.have.length(2);
    expect(result[1]).to.deep.include({ label: "Other", color: "var(--text-disabled)" });
    expect(result[1].data).to.deep.equal([6, 8]);
  });

  it("puts a category without a place in the order after the listed ones", () => {
    const { assign } = loadSlots();
    const result = assign([ds(null, "Uncategorized", [1]), ds(10, "A", [1])], [10, 11]);
    expect(result.map((d) => d.color)).to.deep.equal(["var(--series-3)", "var(--series-1)"]);
  });

  it("maps a scenario or other series by position, folding past eight", () => {
    const { colorAt } = loadSlots();
    expect(colorAt(0)).to.equal("var(--series-1)");
    expect(colorAt(7)).to.equal("var(--series-8)");
    expect(colorAt(8)).to.equal("var(--text-disabled)");
  });
});
