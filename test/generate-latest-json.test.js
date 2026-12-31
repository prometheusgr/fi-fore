const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { generateLatestJson } = require("../scripts/generate-latest-json");

describe("generate-latest-json", () => {
  const testDir = path.join(__dirname, "tmp-release-test");
  const outputPath = path.join(testDir, "latest.json");

  beforeEach(() => {
    // Create test directory
    if (!fs.existsSync(testDir)) {
      fs.mkdirSync(testDir, { recursive: true });
    }

    // Create mock installer files
    fs.writeFileSync(
      path.join(testDir, "fi-fore-0.1.0.exe"),
      "mock windows installer",
    );
    fs.writeFileSync(
      path.join(testDir, "fi-fore-0.1.0.dmg"),
      "mock macos installer",
    );
    fs.writeFileSync(
      path.join(testDir, "fi-fore-0.1.0.AppImage"),
      "mock linux installer",
    );
  });

  afterEach(() => {
    // Clean up test directory
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it("should generate valid latest.json with all platforms", () => {
    const tag = "v0.1.0";
    const manifest = generateLatestJson(testDir, tag, outputPath);

    // Verify the manifest structure
    expect(manifest).to.have.property("version", "0.1.0");
    expect(manifest).to.have.property("tag", "v0.1.0");
    expect(manifest).to.have.property("publishedAt");
    expect(manifest).to.have.property("assets");
    expect(manifest.assets).to.be.an("array");
    expect(manifest.assets).to.have.lengthOf(3);

    // Verify file was written
    expect(fs.existsSync(outputPath)).to.be.true;

    // Verify JSON content
    const fileContent = JSON.parse(fs.readFileSync(outputPath, "utf8"));
    expect(fileContent.version).to.equal("0.1.0");
  });

  it("should include correct platform information", () => {
    const tag = "v0.1.0";
    const manifest = generateLatestJson(testDir, tag, outputPath);

    const platforms = manifest.assets.map((a) => a.platform).sort();
    expect(platforms).to.deep.equal(["linux", "macos", "windows"]);
  });

  it("should include file size and download URL", () => {
    const tag = "v0.1.0";
    const manifest = generateLatestJson(testDir, tag, outputPath);

    for (const asset of manifest.assets) {
      expect(asset).to.have.property("name");
      expect(asset).to.have.property("size");
      expect(asset).to.have.property("url");
      expect(asset.size).to.be.a("number");
      expect(asset.size).to.be.greaterThan(0);
      expect(asset.url).to.match(
        /^https:\/\/github\.com\/prometheusgr\/fi-fore-site\/releases\/download\//,
      );
    }
  });

  it("should handle tag without 'v' prefix", () => {
    const tag = "0.2.0";
    const manifest = generateLatestJson(testDir, tag, outputPath);

    expect(manifest.version).to.equal("0.2.0");
    expect(manifest.tag).to.equal("0.2.0");
  });

  it("should handle publishedAt timestamp", () => {
    const tag = "v0.1.0";
    const beforeTime = new Date();
    const manifest = generateLatestJson(testDir, tag, outputPath);
    const afterTime = new Date();

    const publishedAt = new Date(manifest.publishedAt);
    expect(publishedAt.getTime()).to.be.at.least(beforeTime.getTime());
    expect(publishedAt.getTime()).to.be.at.most(afterTime.getTime());
  });
});
