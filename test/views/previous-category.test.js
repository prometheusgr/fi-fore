const { expect } = require("chai");
const { previousCategory } = require("../../dist/views/helpers/CategoryHelpers");

describe("previousCategory (#2198)", () => {
  it("names a real category the row was changed from", () => {
    expect(previousCategory("Shopping", "Groceries")).to.equal("Shopping");
  });

  it("names nothing when the category is unchanged", () => {
    expect(previousCategory("Groceries", "Groceries")).to.equal(undefined);
  });

  it("names nothing when the import had no category", () => {
    expect(previousCategory(undefined, "Groceries")).to.equal(undefined);
    expect(previousCategory("", "Groceries")).to.equal(undefined);
    expect(previousCategory("  ", "Groceries")).to.equal(undefined);
  });

  it("names nothing when the import left it Uncategorized, in any case", () => {
    expect(previousCategory("Uncategorized", "Groceries")).to.equal(undefined);
    expect(previousCategory("uncategorized", "Groceries")).to.equal(undefined);
  });
});
