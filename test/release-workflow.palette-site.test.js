const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

describe("release workflow ships palette.css to fi-fore-site (#1261)", () => {
  const yaml = fs.readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n");
  const jobStart = (name) => yaml.indexOf(`\n  ${name}:\n`);
  const buildJob = yaml.slice(jobStart("build"), jobStart("deploy"));
  const deployJob = yaml.slice(jobStart("deploy"));

  it("uploads the built dist/palette.css from each build job", () => {
    const upload = buildJob.slice(buildJob.indexOf("uses: actions/upload-artifact"));
    expect(upload.slice(0, upload.search(/\n\s*retention-days:/))).to.include("dist/palette.css");
  });

  it("consolidates palette.css into the release directory", () => {
    expect(deployJob).to.match(/-name "palette\.css"/);
  });

  it("copies palette.css into site-deploy/assets/ after the site clone", () => {
    const clone = deployJob.indexOf("git clone https://x-access-token");
    const copy = deployJob.indexOf("cp release/palette.css site-deploy/assets/");
    expect(copy, "copy step").to.be.greaterThan(-1);
    expect(copy).to.be.greaterThan(clone);
    expect(deployJob).to.match(/mkdir -p site-deploy\/assets/);
  });

  it("commits assets/ beside releases/", () => {
    expect(deployJob).to.match(/git add releases\/ assets\//);
  });
});
