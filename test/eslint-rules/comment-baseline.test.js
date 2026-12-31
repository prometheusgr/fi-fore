const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { Linter } = require("eslint");
const tsParser = require("@typescript-eslint/parser");
const rule = require("../../eslint-rules/single-line-comments");
const baseline = require("../../eslint-rules/comment-baseline.json");

const ROOT = path.join(__dirname, "../..");

function violations(file) {
  return new Linter().verify(
    fs.readFileSync(path.join(ROOT, file), "utf8"),
    {
      files: ["**/*.ts", "**/*.js"],
      languageOptions: { parser: tsParser },
      plugins: { local: { rules: { "single-line-comments": rule } } },
      rules: { "local/single-line-comments": "error" },
    },
    file,
  ).filter((message) => message.ruleId === "local/single-line-comments").length;
}

describe("comment rule baseline", () => {
  it("lists only files that still have multi-line comments", () => {
    const cleared = baseline.filter((file) => !fs.existsSync(path.join(ROOT, file)) || violations(file) === 0);
    expect(cleared, "remove these from eslint-rules/comment-baseline.json").to.deep.equal([]);
  });

  it("counts a TypeScript file with no multi-line comments as clean", () => {
    expect(violations("src/errors/AppError.ts")).to.equal(0);
  });

  it("is sorted, so a diff shows exactly which files were cleared", () => {
    expect(baseline).to.deep.equal([...baseline].sort());
  });
});
