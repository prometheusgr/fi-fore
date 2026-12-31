const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

describe("release workflow Node version", () => {
  it("sets up Node 22+ in every job (better-sqlite3 has no Node 20 Windows prebuilt)", () => {
    const yaml = fs.readFileSync(WORKFLOW, "utf8");
    const majors = [...yaml.matchAll(/node-version:\s*["']?(\d+)/g)].map((m) => Number(m[1]));

    expect(majors).to.not.be.empty;
    majors.forEach((major) => expect(major).to.be.at.least(22));
  });
});
