const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

function serverImageJob() {
  const yaml = fs.readFileSync(WORKFLOW, "utf8");
  const start = yaml.indexOf("\n  server-image:");
  const next = yaml.slice(start + 1).search(/\n {2}[a-z-]+:\s*\n/);
  return yaml.slice(start, next === -1 ? undefined : start + 1 + next);
}

describe("release workflow server-image job", () => {
  it("frees runner disk before the multi-arch image build (it ran out of space in v0.7.1)", () => {
    const job = serverImageJob();
    const freeDisk = job.indexOf("name: Free runner disk space");
    const build = job.indexOf("name: Build and push server image");

    expect(build, "image build step").to.be.greaterThan(-1);
    expect(freeDisk, "free-disk step").to.be.greaterThan(-1);
    expect(freeDisk).to.be.lessThan(build);
  });
});
