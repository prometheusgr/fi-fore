const { expect } = require("chai");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { versionMismatches } = require("../scripts/release-version");

const SCRIPT = path.join(__dirname, "..", "scripts", "release-version.js");
const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

function manifests(version, overrides = {}) {
  return {
    version,
    addonVersion: version,
    arch: ["amd64", "aarch64"],
    buildFrom: {
      amd64: `ghcr.io/prometheusgr/fi-fore:${version}`,
      aarch64: `ghcr.io/prometheusgr/fi-fore:${version}`,
    },
    ...overrides,
  };
}

function writeRepo(dir, { version, addonVersion, arch, buildFrom }) {
  const addonDir = path.join(dir, "homeassistant", "fi-fore");
  fs.mkdirSync(addonDir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(addonDir, "config.json"), JSON.stringify({ version: addonVersion, arch }));
  fs.writeFileSync(path.join(addonDir, "build.json"), JSON.stringify({ build_from: buildFrom }));
}

describe("release-version", () => {
  describe("versionMismatches", () => {
    it("passes when the tag and add-on manifests all match package.json", () => {
      expect(versionMismatches({ ...manifests("0.7.6"), tag: "v0.7.6" })).to.deep.equal([]);
    });

    it("fails a tag that isn't v + the package.json version, naming both", () => {
      const errors = versionMismatches({ ...manifests("0.7.5"), tag: "v0.7.6" });
      expect(errors).to.have.length(1);
      expect(errors[0]).to.include("v0.7.6").and.include("0.7.5");
    });

    it("fails a tag without the v prefix", () => {
      expect(versionMismatches({ ...manifests("0.7.6"), tag: "0.7.6" })).to.have.length(1);
    });

    it("skips the tag comparison when there is no tag (manual run)", () => {
      expect(versionMismatches({ ...manifests("0.7.6"), tag: "" })).to.deep.equal([]);
    });

    it("fails when the add-on config.json version differs, even without a tag", () => {
      const errors = versionMismatches(manifests("0.7.6", { addonVersion: "0.7.5" }));
      expect(errors).to.have.length(1);
      expect(errors[0]).to.include("config.json").and.include("0.7.5").and.include("0.7.6");
    });

    it("fails each build_from tag that differs, naming the architecture", () => {
      const errors = versionMismatches({
        ...manifests("0.7.6", {
          buildFrom: {
            amd64: "ghcr.io/prometheusgr/fi-fore:0.7.5",
            aarch64: "ghcr.io/prometheusgr/fi-fore:0.7.4",
          },
        }),
        tag: "v0.7.6",
      });
      expect(errors).to.have.length(2);
      expect(errors[0]).to.include("amd64").and.include("0.7.5");
      expect(errors[1]).to.include("aarch64").and.include("0.7.4");
    });

    it("fails an add-on architecture missing from build_from", () => {
      const errors = versionMismatches(
        manifests("0.7.6", { buildFrom: { amd64: "ghcr.io/prometheusgr/fi-fore:0.7.6" } }),
      );
      expect(errors).to.have.length(1);
      expect(errors[0]).to.include("aarch64");
    });

    it("fails when the add-on declares no architectures", () => {
      expect(versionMismatches(manifests("0.7.6", { arch: [] }))).to.have.length(1);
    });

    it("fails when package.json has no version, rather than matching an equally missing one", () => {
      const errors = versionMismatches(manifests(undefined, { addonVersion: undefined, buildFrom: {} }));
      expect(errors).to.have.length(1);
      expect(errors[0]).to.include("package.json");
    });
  });

  describe("CLI", () => {
    let dir;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-version-"));
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    function run(...args) {
      return spawnSync(process.execPath, [SCRIPT, ...args, "--root", dir], { encoding: "utf8" });
    }

    it("exits 0 when everything matches the tag", () => {
      writeRepo(dir, manifests("0.7.6"));
      expect(run("v0.7.6").status).to.equal(0);
    });

    it("exits 1 and names both versions when the tag doesn't match package.json", () => {
      writeRepo(dir, manifests("0.7.5"));
      const result = run("v0.7.6");
      expect(result.status).to.equal(1);
      expect(result.stderr).to.include("v0.7.6").and.include("0.7.5");
    });

    it("exits 0 without a tag when the manifests match", () => {
      writeRepo(dir, manifests("0.7.6"));
      expect(run().status).to.equal(0);
    });

    it("exits 1 without a tag when an add-on manifest drifts", () => {
      writeRepo(dir, manifests("0.7.6", { addonVersion: "0.7.5" }));
      expect(run().status).to.equal(1);
    });
  });

  describe("release workflow preflight", () => {
    const yaml = fs.readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n");
    const start = yaml.indexOf("\n  preflight:\n");
    const rest = yaml.slice(start + 1);
    const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
    const preflight = next === -1 ? rest : rest.slice(0, next + 1);

    it("finds the preflight job", () => {
      expect(start).to.be.greaterThan(-1);
    });

    it("checks the version before installing dependencies", () => {
      const check = preflight.indexOf("node scripts/release-version.js");
      expect(check, "version check step").to.be.greaterThan(-1);
      expect(check).to.be.lessThan(preflight.indexOf("npm ci"));
    });

    it("passes the tag only on tag pushes, through env rather than inline", () => {
      expect(preflight).to.include("github.ref_type == 'tag' && github.ref_name || ''");
      expect(preflight).to.match(/node scripts\/release-version\.js "\$RELEASE_TAG"/);
    });

    it("keeps the changelog check for every run", () => {
      expect(preflight).to.match(/node scripts\/changelog\.js notes /);
    });
  });
});
