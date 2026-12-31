const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { renderAppStylesheet } = require("../dist/views/NavigationView");

const root = path.join(__dirname, "..", "src", "views");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

describe("one shared visually-hidden class (#2615)", () => {
  it("/app.css defines .sr-only once", () => {
    const css = renderAppStylesheet();
    expect(css.match(/\.sr-only\s*\{/g)).to.have.length(1);
  });

  for (const [file, old] of [
    ["year/YearStyles.ts", "year-sr"],
    ["year/YearAccounts.ts", "year-sr"],
    ["year/YearLongView.ts", "year-sr"],
    ["accounts/AccountPage.ts", "account-sr"],
    ["accounts/OwnedGroup.ts", "owned-sr"],
  ]) {
    it(`${file} no longer carries ${old}`, () => {
      expect(read(file)).to.not.include(old);
    });
  }

  it("the three views use the shared class", () => {
    expect(read("year/YearAccounts.ts")).to.include('class="sr-only"');
    expect(read("accounts/AccountPage.ts")).to.include('class="sr-only"');
    expect(read("accounts/OwnedGroup.ts")).to.include('class="sr-only"');
  });
});

describe("no other visually-hidden copy is left (#2623)", () => {
  const OLD = ["ratio-sr", "cash-tile-sr", "days-tab-sr", "whatif-sr", "visually-hidden", "period-chip-sr", "app-bar-page-sr", "txn-row-label"];
  const repo = path.join(__dirname, "..");
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return /\.(ts|js)$/.test(entry.name) ? [full] : [];
    });
  const files = ["src", "public", "test"].flatMap((dir) => walk(path.join(repo, dir))).filter((file) => file !== __filename && !file.endsWith("htmx.min.js") && !file.endsWith("chart.js"));

  for (const name of OLD) {
    it(`no file mentions ${name}`, () => {
      const hits = files.filter((file) => fs.readFileSync(file, "utf8").includes(name));
      expect(hits.map((file) => path.relative(repo, file))).to.deep.equal([]);
    });
  }

  it("only SharedStyles declares the clip rule", () => {
    const hits = files.filter((file) => /clip:\s*rect\(0 0 0 0\)/.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(repo, file).replace(/\\/g, "/"));
    expect(hits.sort()).to.deep.equal(["src/views/SharedStyles.ts"]);
  });
});
