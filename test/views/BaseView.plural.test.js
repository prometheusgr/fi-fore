const { expect } = require("chai");
const { plural } = require("../../dist/views/BaseView");

describe("BaseView.plural (#365)", () => {
  it("uses the singular form for exactly one", () => {
    expect(plural(1, "new category", "new categories")).to.equal("1 new category");
  });

  it("uses the plural form for zero and many", () => {
    expect(plural(0, "row", "rows")).to.equal("0 rows");
    expect(plural(36, "new category", "new categories")).to.equal("36 new categories");
  });
});
