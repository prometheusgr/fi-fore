const { expect } = require("chai");
const fs = require("fs");
const { execFileSync } = require("child_process");
const path = require("path");

const root = path.join(__dirname, "..");
// Fictional account suffixes repeat one digit (1111, 2222), so a real export pasted into a test stands out.
const SUFFIX = /(?:Ending in|\b(?:CHK|SAV|CRD)) (\d{2,4})\b/g;
// The first column of a pasted bank row is often the account's own suffix.
const ROW_SUFFIX = /(?:^|["'`])[ \t]*"?(\d{4})"?,"?[A-Za-z]/gm;
// Bank transfers carry the payee's member or policy number: DES:… ID:… CO ID:…
const TRANSFER_ID = /\bID:([A-Z0-9]{5,})/g;
const isFictional = (digits) => /^(\d)\1+$/.test(digits);

// Tracked files only: parallel suites create and delete scratch folders under test/ while this runs.
function testDataFiles() {
  const tracked = execFileSync("git", ["ls-files", "-z", "test"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0");
  return tracked.filter((f) => /\.(js|ts|csv|json)$/.test(f) && fs.existsSync(path.join(root, f)));
}

const readTest = (file) => fs.readFileSync(path.join(root, file), "utf8");

describe("test data holds no real bank export (#2204)", () => {
  it("uses only fictional account suffixes", () => {
    const real = [];
    for (const file of testDataFiles()) {
      const text = fs.readFileSync(path.join(root, file), "utf8");
      for (const [, digits] of text.matchAll(SUFFIX)) if (!isFictional(digits)) real.push(file);
    }
    expect([...new Set(real)]).to.deep.equal([]);
  });

  it("uses only fictional account suffixes in pasted bank rows (#2292)", () => {
    const real = testDataFiles().filter((file) => [...readTest(file).matchAll(ROW_SUFFIX)].some(([, digits]) => !isFictional(digits)));
    expect(real).to.deep.equal([]);
  });

  it("uses only blank bank transfer IDs (#2292)", () => {
    const real = testDataFiles().filter((file) => [...readTest(file).matchAll(TRANSFER_ID)].some(([, id]) => !/^X*0+$/.test(id)));
    expect(real).to.deep.equal([]);
  });

  it("keeps no bank export outside test/fixtures", () => {
    expect(fs.existsSync(path.join(root, "transaction_file"))).to.equal(false);
  });
});
