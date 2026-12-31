const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

describe("Migration files (#1029)", () => {
  it("have unique version numbers", () => {
    const dir = path.join(__dirname, "..", "src", "database", "migrations");
    const versions = fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).map((f) => parseInt(f, 10));
    const duplicates = versions.filter((v, i) => versions.indexOf(v) !== i);
    expect(duplicates).to.deep.equal([]);
  });
});
