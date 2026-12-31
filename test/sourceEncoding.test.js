const { expect } = require("chai");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SKIP_EXT = new Set([".png", ".ico", ".icns", ".jpg", ".jpeg", ".gif", ".woff", ".woff2", ".ttf", ".pdf", ".db", ".sqlite"]);

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (!SKIP_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

describe("source file encoding", () => {
  it("every file under src/ and public/ is valid UTF-8", () => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const bad = [];
    for (const dir of ["src", "public"]) {
      for (const file of listFiles(path.join(ROOT, dir))) {
        try {
          decoder.decode(fs.readFileSync(file));
        } catch {
          bad.push(path.relative(ROOT, file));
        }
      }
    }
    expect(bad).to.deep.equal([]);
  });
});
