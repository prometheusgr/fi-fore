const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const {
  absolutizeManifest,
  absolutizeManifests,
} = require("../scripts/absolutize-update-manifests");

const TAG = "v0.8.0";
const BASE = "https://github.com/prometheusgr/fi-fore-site/releases/download/v0.8.0/";

const MANIFEST = `version: 0.8.0
files:
  - url: fi-fore-0.8.0.exe
    sha512: abc==
    size: 102054999
path: fi-fore-0.8.0.exe
sha512: abc==
releaseNotes: |
  ### New

  path: fi-fore-notes.exe
  - url: notes-link
releaseDate: '2026-10-19T04:19:55.693Z'
`;

describe("absolutize-update-manifests", () => {
  it("points files[].url and path at the GitHub release, leaving the rest alone", () => {
    const out = absolutizeManifest(MANIFEST, TAG);

    expect(out).to.include(`  - url: ${BASE}fi-fore-0.8.0.exe\n`);
    expect(out).to.include(`\npath: ${BASE}fi-fore-0.8.0.exe\n`);
    expect(out).to.include("    sha512: abc==\n    size: 102054999\n");
    expect(out).to.include("  path: fi-fore-notes.exe\n  - url: notes-link\n");
  });

  it("leaves already-absolute URLs unchanged, so a rerun is a no-op", () => {
    const once = absolutizeManifest(MANIFEST, TAG);
    expect(absolutizeManifest(once, TAG)).to.equal(once);
  });

  it("rewrites every latest*.yml in a directory", () => {
    const dir = path.join(__dirname, "tmp-absolutize-test");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.writeFileSync(path.join(dir, "latest.yml"), MANIFEST);
      fs.writeFileSync(
        path.join(dir, "latest-mac.yml"),
        MANIFEST.replace(/\.exe/g, ".dmg"),
      );
      fs.writeFileSync(path.join(dir, "other.yml"), "path: x.exe\n");

      absolutizeManifests(dir, TAG);

      expect(fs.readFileSync(path.join(dir, "latest.yml"), "utf8")).to.include(
        `path: ${BASE}fi-fore-0.8.0.exe`,
      );
      expect(fs.readFileSync(path.join(dir, "latest-mac.yml"), "utf8")).to.include(
        `path: ${BASE}fi-fore-0.8.0.dmg`,
      );
      expect(fs.readFileSync(path.join(dir, "other.yml"), "utf8")).to.equal("path: x.exe\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
