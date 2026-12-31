#!/usr/bin/env node
// Prints "true" when CI must lint and test: node scripts/ci-scope.js <base sha or ""> <branch>
const { execFileSync } = require("child_process");

const DOCS = /\.md$|^docs\/|^agents\/|^\.github\/ISSUE_TEMPLATE\//;
// Code: anything lint or the unit suite reads, so it can turn main red (#1269, #1392, #1277).
const CODE = /^(src|public|test|scripts|eslint-rules|homeassistant)\/|^repository\.json$|^package(-lock)?\.json$|^tsconfig\.json$|^eslint\.config\.mts$/;
const SMALL_BRANCH = /^[0-9]+-(xs|s)-/;

function touchesCode({ changed, branch }) {
  if (!changed) return true;
  if (changed.every((file) => DOCS.test(file))) return false;
  if (SMALL_BRANCH.test(branch || "") && !changed.some((file) => CODE.test(file))) return false;
  return true;
}

function changedSince(base) {
  if (!base || /^0+$/.test(base)) return null;
  return execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" }).split("\n").filter(Boolean);
}

if (require.main === module) {
  const [base, branch] = process.argv.slice(2);
  process.stdout.write(String(touchesCode({ changed: changedSince(base), branch })));
}

module.exports = { touchesCode };
