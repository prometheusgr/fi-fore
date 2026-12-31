const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const WORKFLOW = path.join(__dirname, "..", ".github", "workflows", "release.yaml");

function job(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[\w-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("release workflow signing", () => {
  const yaml = fs.readFileSync(WORKFLOW, "utf8");

  it("signs the server image keylessly by digest", () => {
    const image = job(yaml, "server-image");

    expect(image).to.match(/id-token:\s*write/);
    expect(image).to.include("sigstore/cosign-installer@");
    expect(image).to.match(/cosign sign --yes "?\$\{IMAGE\}@\$\{DIGEST\}"?/);
    expect(image).to.match(/digest:\s*\$\{\{\s*steps\.push\.outputs\.digest\s*\}\}/);
  });

  it("publishes signed checksums and the image pin with the release", () => {
    const deploy = job(yaml, "deploy");

    expect(deploy).to.match(/needs:\s*\[build, server-image\]/);
    expect(deploy).to.match(/id-token:\s*write/);
    expect(deploy).to.include("node scripts/release-verification.js sums");
    expect(deploy).to.include("cosign sign-blob --yes --bundle release/SHA256SUMS.sigstore.json release/SHA256SUMS");
    expect(deploy).to.include("node scripts/release-verification.js notes");
    for (const file of ["release/SHA256SUMS", "release/SHA256SUMS.sigstore.json", "release/*-server-image.txt"]) {
      expect(deploy).to.include(file);
    }
  });

  it("still deploys a manual run, where the tag-only image job is skipped", () => {
    const deploy = job(yaml, "deploy");

    expect(deploy).to.match(/needs\.server-image\.result == 'skipped'/);
  });
});
