const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");
const { versionMismatches } = require("../../scripts/release-version");

const repoRoot = path.resolve(__dirname, "../..");
const addonDir = path.join(repoRoot, "homeassistant", "fi-fore");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Home Assistant add-on packaging (#125). The Supervisor reads these files
 * straight from the repository, so a typo here only surfaces on someone's
 * Home Assistant box — pin the parts the add-on depends on.
 */
describe("Home Assistant add-on manifest", () => {
  const packageVersion = readJson(path.join(repoRoot, "package.json")).version;
  const config = readJson(path.join(addonDir, "config.json"));
  const build = readJson(path.join(addonDir, "build.json"));

  it("has a repository manifest at the repo root so it can be added as a custom repository", () => {
    const repository = readJson(path.join(repoRoot, "repository.json"));
    expect(repository.name).to.be.a("string").and.not.be.empty;
    expect(repository.url).to.equal("https://github.com/prometheusgr/fi-fore");
  });

  it("lists the add-on with the tagline from docs/BRAND.md, as the installer does (#1505)", () => {
    const tagline = "Your money plan for tomorrow, checked against today.";
    expect(config.description).to.equal(tagline);
    expect(readJson(path.join(repoRoot, "package.json")).description).to.equal(tagline);
  });

  it("declares the fields the Supervisor requires", () => {
    for (const key of ["name", "version", "slug", "description", "arch"]) {
      expect(config, key).to.have.property(key);
    }
    expect(config.slug).to.equal("fi_fore");
  });

  it("tracks the app version and builds on its published server image for every architecture", () => {
    expect(config.arch).to.have.members(["amd64", "aarch64"]);
    expect(
      versionMismatches({
        version: packageVersion,
        addonVersion: config.version,
        arch: config.arch,
        buildFrom: build.build_from,
      }),
    ).to.deep.equal([]);
  });

  it("exposes the web UI on a host port the user can remap", () => {
    expect(config.ports).to.deep.equal({ "3000/tcp": 3000 });
    expect(config.ports_description["3000/tcp"]).to.be.a("string");
    expect(config.webui).to.equal("http://[HOST]:[PORT:3000]/");
  });

  it("lets the user supply a session secret, generated when left blank", () => {
    expect(config.options).to.deep.equal({ session_secret: "" });
    expect(config.schema).to.deep.equal({ session_secret: "password?" });
  });

  it("stops the add-on for backups so SQLite WAL files are captured consistently", () => {
    expect(config.backup).to.equal("cold");
  });

  it("ships a Dockerfile that runs the add-on entry point on the build_from image", () => {
    const dockerfile = fs.readFileSync(path.join(addonDir, "Dockerfile"), "utf8");
    expect(dockerfile).to.match(/^ARG BUILD_FROM$/m);
    expect(dockerfile).to.match(/^FROM \$BUILD_FROM$/m);
    expect(dockerfile).to.match(/CMD \["node", "dist\/server-ha-addon\.js"\]/);
  });

  it("documents installation for Home Assistant users", () => {
    expect(fs.existsSync(path.join(addonDir, "DOCS.md"))).to.equal(true);
  });
});
