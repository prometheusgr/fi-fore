const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

describe("release workflow deploy job", () => {
  it("downloads only installer artifacts (the .dockerbuild record can't be extracted)", () => {
    const yaml = fs.readFileSync(WORKFLOW, "utf8");
    const step = yaml.slice(yaml.indexOf("uses: actions/download-artifact"));
    const withBlock = step.slice(0, step.search(/\n\s*- name:/));

    expect(withBlock).to.match(/pattern:\s*["']?release-\*/);
  });
});
