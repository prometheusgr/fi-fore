const { expect } = require("chai");
const path = require("path");

const root = path.join(__dirname, "..");
const pkg = require(path.join(root, "package.json"));
const tsconfig = require(path.join(root, "tsconfig.json"));

describe("Quick test loop (#420)", () => {
  it("builds incrementally", () => {
    expect(tsconfig.compilerOptions.incremental).to.equal(true);
  });

  it("keeps the build info inside outDir, so deleting dist forces a full rebuild", () => {
    const { outDir, tsBuildInfoFile } = tsconfig.compilerOptions;
    const relative = path.relative(path.join(root, outDir), path.join(root, tsBuildInfoFile));
    expect(relative.startsWith("..") || path.isAbsolute(relative)).to.equal(false);
  });

  it("test:quick builds, then runs only the given files and stops at the first failure", () => {
    const script = pkg.scripts["test:quick"];
    expect(script).to.match(/^npm run build && /);
    expect(script).to.include("--bail");
    expect(script).not.to.include("test/**");
  });

  it("test:quick skips the full-suite pre/post hooks", () => {
    expect(pkg.scripts).not.to.have.property("pretest:quick");
    expect(pkg.scripts).not.to.have.property("posttest:quick");
  });
});
