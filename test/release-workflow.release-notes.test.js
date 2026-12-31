const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

function job(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).to.be.greaterThan(-1);
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("release workflow release notes", () => {
  const yaml = fs.readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n");

  it("preflight fails when CHANGELOG.md has no section for the version", () => {
    expect(job(yaml, "preflight")).to.match(/node scripts\/changelog\.js notes /);
  });

  it("build writes the notes where electron-builder puts them into latest.yml, before packaging", () => {
    const build = job(yaml, "build");
    const notes = build.search(/node scripts\/changelog\.js notes .+ build\/release-notes\.md/);
    expect(notes, "notes step").to.be.greaterThan(-1);
    expect(notes).to.be.lessThan(build.indexOf("npm run dist"));
  });

  it("deploy uses the notes as the fi-fore-site release body, on create and on rerun", () => {
    const deploy = job(yaml, "deploy");
    expect(deploy).to.match(/gh release create[\s\S]*--notes-file/);
    expect(deploy).to.match(/gh release edit[\s\S]*--notes-file/);
    expect(deploy).not.to.include('--notes "Release');
  });

  it("every job reads the notes for the package.json version, not the ref name", () => {
    const calls = yaml.match(/node scripts\/changelog\.js notes [^\n]+/g);
    expect(calls).to.have.length(3);
    for (const call of calls) expect(call).to.include("require('./package.json').version");
  });

  it("preflight checks the notes before installing dependencies", () => {
    const preflight = job(yaml, "preflight");
    expect(preflight.indexOf("changelog.js notes")).to.be.lessThan(preflight.indexOf("npm ci"));
  });

  it("deploy publishes changelog.json to fi-fore-site", () => {
    expect(job(yaml, "deploy")).to.match(/node scripts\/changelog\.js json site-deploy\/releases\/changelog\.json/);
  });
});
