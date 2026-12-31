const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const repoRoot = path.join(__dirname, "..");
const vendored = new Set(["chart.js", "htmx.min.js"]);
const debugCall = /console\.(log|info|debug)\(/;

function listFiles(dir, extension) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full, extension);
    return entry.name.endsWith(extension) ? [full] : [];
  });
}

function browserSources() {
  const scripts = fs
    .readdirSync(path.join(repoRoot, "public"))
    .filter((name) => name.endsWith(".js") && !vendored.has(name))
    .map((name) => path.join(repoRoot, "public", name));
  return [...scripts, ...listFiles(path.join(repoRoot, "src/views"), ".ts")];
}

// Inline <script> blocks in views are template strings, which ESLint's no-console cannot see.
describe("browser code ships no debug console output", () => {
  it("has no console.log/info/debug in public scripts or views", () => {
    const offenders = browserSources().flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => debugCall.test(line))
        .map(({ index }) => `${path.relative(repoRoot, file)}:${index + 1}`),
    );
    expect(offenders).to.deep.equal([]);
  });
});
