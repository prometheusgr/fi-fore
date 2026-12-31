#!/usr/bin/env node

/**
 * Lints only the files changed since a base ref, so the gate covers new work
 * without waiting on the tree's pre-existing lint debt.
 *
 * Base: --base <ref>, else LINT_BASE, else origin/main, else main, else HEAD.
 */

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const LINT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
const IGNORED_DIRS = [
  "backups/",
  "data/",
  "dist/",
  "node_modules/",
  "release/",
  "server-dev-data/",
  "test-results/",
];
// Vendored libraries: ESLint ignores these too.
const IGNORED_FILES = new Set(["public/chart.js", "public/htmx.min.js"]);

const ROOT = path.join(__dirname, "..");
const ESLINT = path.join(ROOT, "node_modules", "eslint", "bin", "eslint.js");

function filterLintable(files) {
  const seen = new Set();
  const lintable = [];

  for (const raw of files) {
    const file = raw.replace(/\\/g, "/").trim();
    if (!file || seen.has(file)) continue;
    if (!LINT_EXTENSIONS.has(path.posix.extname(file))) continue;
    if (IGNORED_FILES.has(file)) continue;
    if (IGNORED_DIRS.some((dir) => file.startsWith(dir))) continue;

    seen.add(file);
    lintable.push(file);
  }

  return lintable;
}

function baseFromArgs(argv, env = {}) {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--base") {
      const ref = argv[index + 1];
      if (!ref || ref.startsWith("--")) {
        throw new Error("--base needs a git ref");
      }
      return ref;
    }

    if (arg.startsWith("--base=")) {
      const ref = arg.slice("--base=".length);
      if (!ref) throw new Error("--base needs a git ref");
      return ref;
    }
  }

  return env.LINT_BASE || null;
}

function assertRef(ref) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", ref], {
      cwd: ROOT,
      stdio: "ignore",
    });
  } catch {
    throw new Error(`lint-changed: unknown git ref: ${ref}`);
  }
}

function resolveBase(explicit) {
  if (explicit) {
    assertRef(explicit);
    return explicit;
  }

  for (const ref of ["origin/main", "main"]) {
    try {
      execFileSync("git", ["rev-parse", "--verify", "--quiet", ref], {
        cwd: ROOT,
        stdio: "ignore",
      });
      return ref;
    } catch {
      // Try the next ref.
    }
  }
  return "HEAD";
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function collectChangedFiles(base) {
  const mergeBase = git(["merge-base", base, "HEAD"]).trim();
  const tracked = git([
    "diff",
    "--name-only",
    "--diff-filter=ACMRT",
    mergeBase,
  ]).split("\n");
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).split(
    "\n",
  );

  return filterLintable([...tracked, ...untracked]);
}

function main(argv = process.argv.slice(2), env = process.env) {
  if (!fs.existsSync(ESLINT)) {
    console.error("lint-changed: ESLint not installed. Run `npm install`.");
    return 1;
  }

  const base = (() => {
    try {
      return resolveBase(baseFromArgs(argv, env));
    } catch (error) {
      console.error(error.message);
      return null;
    }
  })();
  if (!base) return 1;

  const files = collectChangedFiles(base);
  if (files.length === 0) {
    console.log(`lint-changed: no lintable changes since ${base}`);
    return 0;
  }

  console.log(`lint-changed: ${files.length} file(s) since ${base}`);
  const result = spawnSync(process.execPath, [ESLINT, ...files], {
    cwd: ROOT,
    stdio: "inherit",
  });

  return typeof result.status === "number" ? result.status : 1;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  filterLintable,
  baseFromArgs,
  collectChangedFiles,
  main,
};
