const fs = require("fs");
const path = require("path");
const { expect } = require("chai");

const PUBLIC_DIR = path.join(__dirname, "..", "public");

function titlesIn(html) {
  return (html.match(/<title>[\s\S]*?<\/title>/g) || []).map((tag) =>
    tag.replace(/<\/?title>/g, ""),
  );
}

describe("public HTML document titles (#1788)", () => {
  const htmlFiles = fs
    .readdirSync(PUBLIC_DIR)
    .filter((f) => f.endsWith(".html"));

  it("finds the public HTML pages to check", () => {
    expect(htmlFiles).to.include("index.html");
  });

  it("titles the app shell fi-fore, not the dev title", () => {
    const shell = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
    expect(titlesIn(shell)).to.deep.equal(["fi-fore"]);
  });

  for (const file of htmlFiles) {
    it(`${file} uses only "fi-fore" or "<page> - fi-fore" titles`, () => {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, file), "utf8");
      for (const title of titlesIn(html)) {
        expect(
          title === "fi-fore" || /^.+ - fi-fore$/.test(title),
          `bad title "${title}" in ${file}`,
        ).to.equal(true);
      }
    });
  }
});
