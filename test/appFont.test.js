const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { renderAppStylesheet } = require("../dist/views/NavigationView");
const { getAuthStyles } = require("../dist/views/LoginView");

const ROOT = path.join(__dirname, "..");
const FONT_DIR = path.join(ROOT, "public", "fonts", "atkinson-hyperlegible-next");
const FAMILY = "Atkinson Hyperlegible Next";
const EXTERNAL_URL = /url\(\s*['"]?(?:[a-z][a-z0-9+.-]*:)?\/\/|fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net/i;

function filesUnder(dir, extensions) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full, extensions);
    return extensions.includes(path.extname(entry.name)) ? [full] : [];
  });
}

function fontFaceUrls(css) {
  const faces = css.match(/@font-face\s*\{[^}]*\}/g) || [];
  return faces.flatMap((face) => [...face.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]));
}

describe("app typeface: Atkinson Hyperlegible Next, bundled (#2344)", () => {
  const stylesheets = { "/app.css": renderAppStylesheet(), "login and setup": getAuthStyles() };

  for (const [name, css] of Object.entries(stylesheets)) {
    describe(name, () => {
      it("declares the font with @font-face served from the app's own /fonts/", () => {
        expect(css).to.match(new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*'${FAMILY}'`));
        const urls = fontFaceUrls(css);
        expect(urls).to.not.be.empty;
        for (const url of urls) {
          expect(url).to.match(/^\/fonts\/atkinson-hyperlegible-next\/[\w-]+\.woff2$/);
          expect(fs.existsSync(path.join(ROOT, "public", url)), url).to.equal(true);
        }
      });

      it("puts the font first in --font-sans and keeps the system stack after it", () => {
        expect(css).to.match(new RegExp(`--font-sans:\\s*'${FAMILY}',\\s*-apple-system,\\s*BlinkMacSystemFont,\\s*'Segoe UI'`));
      });
    });
  }

  it("sets text in the font through --font-sans on the body and the auth screens", () => {
    expect(renderAppStylesheet()).to.match(/body\s*\{[^}]*font-family:\s*var\(--font-sans\)/);
    expect(getAuthStyles()).to.match(/body\s*\{[^}]*font-family:\s*var\(--font-sans\)/);
  });

  it("sets buttons and form fields in the font too, which browsers don't inherit by default", () => {
    const controls = /button,\s*input,\s*select,\s*textarea\s*\{[^}]*font-family:\s*inherit/;
    expect(renderAppStylesheet()).to.match(controls);
    expect(getAuthStyles()).to.match(controls);
  });

  it("keeps figures tabular app-wide, as the system font's were, so money columns align", () => {
    expect(renderAppStylesheet()).to.match(/body\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
    expect(getAuthStyles()).to.match(/body\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });

  it("sets money in the app font with tabular figures, not in a monospace font", () => {
    const offenders = filesUnder(path.join(ROOT, "src"), [".ts"]).flatMap((file) =>
      (fs.readFileSync(file, "utf8").match(/[^{}]*\{[^{}]*tabular-nums[^{}]*\}/g) || [])
        .filter((rule) => /font-family:[^;]*(font-mono|monospace)/.test(rule))
        .map((rule) => `${path.relative(ROOT, file)}: ${rule.split("{")[0].trim()}`),
    );

    expect(offenders).to.deep.equal([]);
  });

  it("ships only woff2 files and the SIL Open Font License in the font folder", () => {
    const names = fs.readdirSync(FONT_DIR);
    expect(names).to.include("OFL.txt");
    expect(names.filter((n) => n !== "OFL.txt").every((n) => n.endsWith(".woff2")), names.join(", ")).to.equal(true);
    for (const n of names.filter((f) => f.endsWith(".woff2"))) {
      expect(fs.readFileSync(path.join(FONT_DIR, n)).subarray(0, 4).toString("ascii"), n).to.equal("wOF2");
    }
    expect(fs.readFileSync(path.join(FONT_DIR, "OFL.txt"), "utf8")).to.include("SIL Open Font License, Version 1.1");
  });

  it("never fetches a font or stylesheet from the internet", () => {
    const sources = [...filesUnder(path.join(ROOT, "src"), [".ts"]), ...filesUnder(path.join(ROOT, "public"), [".css", ".html", ".js"])]
      .filter((file) => !/[\\/](htmx\.min|chart)\.js$/.test(file));
    const offenders = sources.filter((file) => EXTERNAL_URL.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(ROOT, file));
    const rendered = Object.entries(stylesheets).filter(([, css]) => EXTERNAL_URL.test(css)).map(([name]) => name);

    expect([...offenders, ...rendered]).to.deep.equal([]);
  });
});
