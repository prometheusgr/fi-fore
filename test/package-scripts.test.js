const { expect } = require("chai");
const pkg = require("../package.json");

describe("package.json scripts", () => {
  it("compiles before packaging so npm run dist never ships a stale dist/", () => {
    expect(pkg.scripts.predist).to.equal("npm run build");
  });
});
