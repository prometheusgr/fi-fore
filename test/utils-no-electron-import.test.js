const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

const UTILS_DIR = path.join(__dirname, "..", "src", "utils");

function tsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("src/utils layering (#2081)", () => {
  it("no util imports from src/electron", () => {
    const offenders = tsFiles(UTILS_DIR).filter((file) =>
      /from\s+["'][^"']*electron\//.test(fs.readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(UTILS_DIR, file))).to.deep.equal([]);
  });
});
