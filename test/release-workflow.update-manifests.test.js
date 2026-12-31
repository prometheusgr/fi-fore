const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

describe("release workflow update manifests", () => {
  const yaml = fs.readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n");

  it("points latest*.yml at the release assets before copying them to Pages", () => {
    const rewrite = yaml.search(/node scripts\/absolutize-update-manifests\.js release "\$\{TAG\}"/);
    expect(rewrite, "rewrite step").to.be.greaterThan(-1);
    expect(rewrite).to.be.lessThan(yaml.indexOf("cp release/latest*.yml site-deploy/releases/"));
  });
});
