const { expect } = require("chai");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { extractSection, parseReleases } = require("../scripts/changelog");

const SCRIPT = path.join(__dirname, "..", "scripts", "changelog.js");

const SAMPLE = `# Changelog

Intro text.

## [0.8.0] - 2026-11-01

### New
- Thing one

## [0.7.10] - 2026-10-20

- Fix two

## [0.7.1] - 2026-10-10

- Fix one
`;

describe("changelog", () => {
  describe("extractSection", () => {
    it("returns the notes under a version's heading, without the heading", () => {
      expect(extractSection(SAMPLE, "0.8.0")).to.equal("### New\n- Thing one");
    });

    it("stops at the next release heading", () => {
      expect(extractSection(SAMPLE, "0.7.10")).to.equal("- Fix two");
    });

    it("matches the version exactly, not as a prefix", () => {
      expect(extractSection(SAMPLE, "0.7.1")).to.equal("- Fix one");
    });

    it("accepts a v-prefixed tag", () => {
      expect(extractSection(SAMPLE, "v0.7.1")).to.equal("- Fix one");
    });

    it("returns null when the version has no section", () => {
      expect(extractSection(SAMPLE, "0.9.0")).to.equal(null);
    });

    it("returns null when the section is empty", () => {
      expect(extractSection("## [1.0.0] - 2026-01-01\n\n## [0.9.0] - 2025-12-01\n- x\n", "1.0.0")).to.equal(null);
    });

    it("ignores a section that isn't a released version", () => {
      expect(extractSection("## [Unreleased]\n- draft\n", "Unreleased")).to.equal(null);
    });

    it("handles CRLF line endings", () => {
      expect(extractSection(SAMPLE.replace(/\n/g, "\r\n"), "0.7.10")).to.equal("- Fix two");
    });
  });

  describe("parseReleases", () => {
    it("lists every release newest first with version, date and notes", () => {
      expect(parseReleases(SAMPLE)).to.deep.equal([
        { version: "0.8.0", date: "2026-11-01", notes: "### New\n- Thing one" },
        { version: "0.7.10", date: "2026-10-20", notes: "- Fix two" },
        { version: "0.7.1", date: "2026-10-10", notes: "- Fix one" },
      ]);
    });

    it("leaves out an Unreleased section and its notes", () => {
      const releases = parseReleases("## [Unreleased]\n- draft\n\n" + SAMPLE);
      expect(releases.map((r) => r.version)).to.deep.equal(["0.8.0", "0.7.10", "0.7.1"]);
      expect(releases[0].notes).not.to.include("draft");
    });
  });

  describe("CLI", () => {
    let dir;
    let changelog;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "changelog-"));
      changelog = path.join(dir, "CHANGELOG.md");
      fs.writeFileSync(changelog, SAMPLE);
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("notes writes a version's section to a file", () => {
      const out = path.join(dir, "notes.md");
      execFileSync(process.execPath, [SCRIPT, "notes", "0.8.0", out, "--changelog", changelog]);
      expect(fs.readFileSync(out, "utf8")).to.equal("### New\n- Thing one\n");
    });

    it("notes exits non-zero naming the version when the section is missing", () => {
      let error;
      try {
        execFileSync(process.execPath, [SCRIPT, "notes", "0.9.0", "--changelog", changelog], { stdio: "pipe" });
      } catch (e) {
        error = e;
      }
      expect(error, "expected a non-zero exit").to.exist;
      expect(error.stderr.toString()).to.include("0.9.0");
    });

    it("prints usage instead of crashing when --changelog has no path", () => {
      let error;
      try {
        execFileSync(process.execPath, [SCRIPT, "notes", "0.8.0", "--changelog"], { stdio: "pipe" });
      } catch (e) {
        error = e;
      }
      expect(error, "expected a non-zero exit").to.exist;
      expect(error.stderr.toString()).to.include("Usage:");
    });

    it("json writes every release as JSON", () => {
      const out = path.join(dir, "changelog.json");
      execFileSync(process.execPath, [SCRIPT, "json", out, "--changelog", changelog]);
      const json = JSON.parse(fs.readFileSync(out, "utf8"));
      expect(json.releases.map((r) => r.version)).to.deep.equal(["0.8.0", "0.7.10", "0.7.1"]);
    });

    it("json keeps newer releases already published, so rerunning an old tag loses nothing", () => {
      const out = path.join(dir, "changelog.json");
      const published = { version: "0.9.0", date: "2026-12-01", notes: "- Newer" };
      fs.writeFileSync(out, JSON.stringify({ releases: [published, { version: "0.8.0", date: "x", notes: "old" }] }));

      execFileSync(process.execPath, [SCRIPT, "json", out, "--changelog", changelog]);

      const json = JSON.parse(fs.readFileSync(out, "utf8"));
      expect(json.releases.map((r) => r.version)).to.deep.equal(["0.9.0", "0.8.0", "0.7.10", "0.7.1"]);
      expect(json.releases[0]).to.deep.equal(published);
      expect(json.releases[1].notes).to.equal("### New\n- Thing one");
    });
  });

  describe("CHANGELOG.md", () => {
    const repoChangelog = fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8");

    it("has a section for the current package.json version", () => {
      const { version } = require("../package.json");
      expect(extractSection(repoChangelog, version), `CHANGELOG.md needs a ## [${version}] section`).to.be.a("string");
    });

    it("dates every release heading", () => {
      for (const release of parseReleases(repoChangelog)) {
        expect(release.date, release.version).to.match(/^\d{4}-\d{2}-\d{2}$/);
      }
    });
  });
});
