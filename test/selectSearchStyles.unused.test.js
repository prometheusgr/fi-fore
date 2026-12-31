const { expect } = require("chai");
const { getAllSharedStyles } = require("../dist/views/SharedStyles");

// #2477: every category picker mutes an unused category with the one class and token, in every page's shared CSS.
describe("Unused category style (#2477)", () => {
  it("colors the shared class with the --text-unused token", () => {
    expect(getAllSharedStyles()).to.match(/\.category-unused\s*\{\s*color:\s*var\(--text-unused\);/);
  });
});
