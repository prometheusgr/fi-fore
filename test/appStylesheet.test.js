const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { getAllSharedStyles } = require("../dist/views/SharedStyles");
const {
  generateNavigationStyles,
  generatePageWrapper,
  generateImportWindowPage,
  renderAppStylesheet,
} = require("../dist/views/NavigationView");
const { createAppStylesheetRouter } = require("../dist/routes/appStylesheet");

const STYLESHEET_LINK = '<link rel="stylesheet" href="/app.css">';
const withoutStyleTags = (html) => html.replace(/<\/?style[^>]*>/g, "");

describe("static app stylesheet (#1696)", () => {
  describe("renderAppStylesheet()", () => {
    it("is the shared and navigation CSS from the TS source, without <style> tags", () => {
      const css = renderAppStylesheet();

      expect(css).to.not.match(/<\/?style/);
      expect(css).to.include(withoutStyleTags(getAllSharedStyles()).trim());
      expect(css).to.include(withoutStyleTags(generateNavigationStyles()).trim());
      expect(css.indexOf(":root")).to.be.lessThan(css.indexOf(".page-container"));
    });
  });

  describe("GET /app.css", () => {
    const app = express();
    app.use(createAppStylesheetRouter());

    it("serves the stylesheet as CSS that the browser revalidates", async () => {
      const res = await request(app).get("/app.css").expect(200);

      expect(res.headers["content-type"]).to.match(/^text\/css/);
      expect(res.headers["cache-control"]).to.equal("no-cache");
      expect(res.headers.etag).to.be.a("string");
      expect(res.text).to.equal(renderAppStylesheet());
    });

    it("answers 304 to the current ETag and the new CSS to an older one", async () => {
      const { headers } = await request(app).get("/app.css").expect(200);

      await request(app).get("/app.css").set("If-None-Match", headers.etag).expect(304);
      const stale = await request(app).get("/app.css").set("If-None-Match", '"older-version"').expect(200);
      expect(stale.text).to.equal(renderAppStylesheet());
    });
  });

  describe("pages link it instead of inlining it", () => {
    const sharedBody = withoutStyleTags(getAllSharedStyles()).trim().slice(0, 200);
    const navBody = withoutStyleTags(generateNavigationStyles()).trim().slice(0, 200);

    it("leaves the shared and navigation CSS out of every page wrapper", () => {
      const html = generatePageWrapper("Check-in", "<p>x</p>", "days");

      expect(html).to.not.include(sharedBody);
      expect(html).to.not.include(navBody);
      expect(html).to.not.include("<style");
    });

    it("leaves no view inlining the shared CSS on its own", () => {
      const viewsDir = path.join(__dirname, "..", "src", "views");
      const inlining = fs
        .readdirSync(viewsDir, { recursive: true })
        .filter((file) => file.endsWith(".ts") && !/^(NavigationView|SharedStyles|BaseView)\.ts$/.test(file))
        .filter((file) => /\b(getAllSharedStyles|generatePageStyles)\(/.test(fs.readFileSync(path.join(viewsDir, file), "utf8")));

      expect(inlining).to.deep.equal([]);
      expect(require("../dist/views/BaseView").generatePageStyles).to.equal(undefined);
    });

    it("links it once from the app shell, after the shell's own styles", () => {
      const shell = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

      expect(shell.split(STYLESHEET_LINK)).to.have.length(2);
      expect(shell.indexOf(STYLESHEET_LINK)).to.be.greaterThan(shell.lastIndexOf("</style>"));
      expect(shell.indexOf(STYLESHEET_LINK)).to.be.lessThan(shell.indexOf("</head>"));
    });

    it("links it from the standalone import window and leaves its swaps bare", () => {
      const page = generateImportWindowPage("Import", "<p>x</p>");

      expect(page.indexOf(STYLESHEET_LINK)).to.be.within(0, page.indexOf("</head>"));
      expect(page).to.not.include(sharedBody);
      expect(page).to.not.include(navBody);
      expect(generateImportWindowPage("Import", "<p>x</p>", true)).to.equal("<p>x</p>");
    });

    it("escapes the import window's title", () => {
      const page = generateImportWindowPage("A & <b>", "<p>x</p>");

      expect(page).to.include("<title>A &amp; &lt;b&gt; - fi-fore</title>");
      expect(page).to.not.include("<b>");
    });
  });
});
