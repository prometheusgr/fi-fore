/**
 * Issue #863: a require whose case differs from the file on disk resolves on
 * Windows/macOS and breaks on Linux, where the release preflight runs.
 */

const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SCANNED_DIRS = ["src", "test"];
const SOURCE_EXT = /\.(js|ts)$/;
const SPECIFIER = /(?:require\(\s*|\bfrom\s+|\bimport\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']*)["']/g;
const RESOLVE_SUFFIXES = ["", ".js", ".ts", ".json", "/index.js", "/index.ts"];

const listSourceFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : listSourceFiles(full);
    }
    return SOURCE_EXT.test(entry.name) ? [full] : [];
  });

// Each directory is listed once: a readdir per candidate made the scan take ~11 s on Windows.
const listings = new Map();
const listDirectory = (dir) => {
  try {
    return fs.statSync(dir).isDirectory() ? new Set(fs.readdirSync(dir)) : null;
  } catch {
    return null;
  }
};
const namesIn = (dir) => {
  if (!listings.has(dir)) listings.set(dir, listDirectory(dir));
  return listings.get(dir);
};

// Compares each segment against readdir, which reports on-disk case on every OS.
const existsWithExactCase = (target) => {
  const relative = path.relative(ROOT, target);
  let current = ROOT;
  for (const segment of relative.split(path.sep)) {
    const names = namesIn(current);
    if (!names || !names.has(segment)) return false;
    current = path.join(current, segment);
  }
  return true;
};

// Same paths recur across files; existsSync is slow on Windows for missing paths.
const existence = new Map();
const exists = (target) => {
  if (!existence.has(target)) existence.set(target, fs.existsSync(target));
  return existence.get(target);
};

const findCaseMismatches = (file) => {
  const mismatches = [];
  const text = fs.readFileSync(file, "utf8");
  for (const [, specifier] of text.matchAll(SPECIFIER)) {
    const base = path.resolve(path.dirname(file), specifier);
    const candidates = RESOLVE_SUFFIXES.map((suffix) => base + suffix);
    const anyExists = candidates.some(exists);
    if (anyExists && !candidates.some(existsWithExactCase)) {
      mismatches.push(`${path.relative(ROOT, file)}: ${specifier}`);
    }
  }
  return mismatches;
};

describe("relative require paths match file case on disk (#863)", () => {
  it("has no require or import whose case differs from the file", () => {
    const mismatches = SCANNED_DIRS.flatMap((dir) =>
      listSourceFiles(path.join(ROOT, dir)).flatMap(findCaseMismatches),
    );
    expect(mismatches).to.deep.equal([]);
  });

  it("flags a specifier whose case differs from the file", () => {
    const wrongCase = path.join(ROOT, "src", "utils", "PathUtils");
    expect(existsWithExactCase(wrongCase + ".ts")).to.equal(false);
    expect(existsWithExactCase(path.join(ROOT, "src", "utils", "pathUtils.ts"))).to.equal(true);
  });
});
