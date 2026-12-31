const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
// Casing rule in docs/BRAND.md: `fi-fore` in prose. Code identifiers (fifore) are not copy and stay allowed.
const BAD_CASING = /(?<![A-Za-z])(Fi-Fore|Fi-fore|FiFore|Fifore)(?![A-Za-z])/g;

function walk(dir, ext) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(rel, ext);
    return ext.some((suffix) => rel.endsWith(suffix)) ? [rel] : [];
  });
}

function scannedFiles() {
  return [
    ...walk("src/views", [".ts"]),
    ...walk("public", [".js", ".html"]),
    ...walk("homeassistant", [".json", ".md", ".yaml", ".yml", ".txt", "Dockerfile"]),
    "README.md",
  ].sort();
}

function casingBreaches(text) {
  return [...text.matchAll(BAD_CASING)].map((match) => match[1]);
}

// Only the electron-builder `build` block is user-visible copy (product name, installer text).
function packageBuildStrings() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  return JSON.stringify(pkg.build ?? {});
}

function currentBreaches() {
  const found = {};
  for (const file of scannedFiles()) {
    const phrases = casingBreaches(fs.readFileSync(path.join(ROOT, file), "utf8"));
    if (phrases.length > 0) found[file] = phrases;
  }
  const buildPhrases = casingBreaches(packageBuildStrings());
  if (buildPhrases.length > 0) found["package.json (build)"] = buildPhrases;
  return found;
}

describe("brand casing guard: the name is fi-fore in user-facing text (#1791)", () => {
  it("finds no Fi-Fore, Fi-fore, FiFore or Fifore in views, browser scripts, README, add-on or build config", () => {
    expect(
      currentBreaches(),
      "docs/BRAND.md › Decision: casing is fi-fore. Fix the copy, not the test",
    ).to.deep.equal({});
  });

  it("scans the user-facing surfaces the rule names", () => {
    const files = scannedFiles();
    expect(files).to.include("src/views/NavigationView.ts");
    expect(files).to.include("public/nav-controller.js");
    expect(files).to.include("public/index.html");
    expect(files).to.include("README.md");
    expect(files).to.include("homeassistant/fi-fore/config.json");
  });

  it("flags the bad spellings and leaves the code identifiers alone", () => {
    expect(casingBreaches("<h1>Fi-Fore</h1>")).to.deep.equal(["Fi-Fore"]);
    expect(casingBreaches("Welcome to FiFore and Fifore")).to.deep.equal(["FiFore", "Fifore"]);
    expect(casingBreaches("Fi-fore helps")).to.deep.equal(["Fi-fore"]);
    expect(casingBreaches("cookie fifore_session, event fifore:balances-changed, fi-fore")).to.deep.equal([]);
    expect(casingBreaches("window.__fiForeUpdateBanner and fiFore field")).to.deep.equal([]);
  });
});
