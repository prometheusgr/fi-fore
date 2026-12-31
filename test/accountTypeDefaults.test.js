const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const {
  AccountType,
  DEFAULT_ACCOUNT_TYPES,
  accountTypeOf,
  isAccountType,
} = require("../dist/models/Account");

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

describe("account type defaults (#1636)", function () {
  it("defaults to all three account types", function () {
    expect(DEFAULT_ACCOUNT_TYPES).to.deep.equal([
      AccountType.CASH,
      AccountType.CREDIT,
      AccountType.INVESTMENT,
    ]);
  });

  it("accountTypeOf falls back to cash for a missing type", function () {
    expect(accountTypeOf(undefined)).to.equal("cash");
    expect(accountTypeOf(null)).to.equal("cash");
    expect(accountTypeOf("")).to.equal("cash");
    expect(accountTypeOf("credit")).to.equal("credit");
  });

  it("isAccountType accepts only the three types", function () {
    expect(isAccountType("investment")).to.equal(true);
    expect(isAccountType("savings")).to.equal(false);
  });

  it("no source file retypes the default list or the cash fallback", function () {
    const offenders = [];
    for (const file of sourceFiles(path.join(__dirname, "..", "src"))) {
      const text = fs.readFileSync(file, "utf8");
      if (/\[\s*"cash",\s*"credit"(,\s*"investment")?\s*\]/.test(text)) {
        offenders.push(`${path.relative(process.cwd(), file)}: default list`);
      }
      if (/account_?[tT]ype\s*(\|\||\?\?)\s*"cash"/.test(text)) {
        offenders.push(`${path.relative(process.cwd(), file)}: cash fallback`);
      }
    }
    expect(offenders).to.deep.equal([]);
  });
});
