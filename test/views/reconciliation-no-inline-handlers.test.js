/**
 * #304: reconciliation controls are wired by public/reconciliation-controller.js,
 * not inline on* attributes.
 */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const ROOT = process.cwd();
const INLINE_HANDLER = /\son(click|change|submit|input|keydown|keyup|blur|focus)\s*=/i;

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

function inlineHandlerLines(file) {
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line, i) => `${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`)
    .filter((line) => INLINE_HANDLER.test(line));
}

describe("Reconciliation controls have no inline handlers (#304)", function () {
  it("src/views/reconciliation emits none", function () {
    const files = filesUnder(path.join(ROOT, "src", "views", "reconciliation"));
    expect(files.flatMap(inlineHandlerLines)).to.deep.equal([]);
  });

  it("the reconciliation controller builds none in the browser", function () {
    expect(inlineHandlerLines(path.join(ROOT, "public", "reconciliation-controller.js"))).to.deep.equal([]);
  });
});
