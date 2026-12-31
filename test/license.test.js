const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

describe("license declaration (#1193)", () => {
  it("ships the AGPL-3.0 text as LICENSE", () => {
    expect(read("LICENSE")).to.match(/^\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  });

  it("declares AGPL-3.0-only in package.json and the lockfile root", () => {
    expect(JSON.parse(read("package.json")).license).to.equal("AGPL-3.0-only");
    expect(JSON.parse(read("package-lock.json")).packages[""].license).to.equal("AGPL-3.0-only");
  });
});
