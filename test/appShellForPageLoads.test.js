const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { appShellForPageLoads } = require("../dist/middleware/appShellForPageLoads");
const { wrapWithNavigation } = require("../dist/views/BaseView");

function createApp() {
  const app = express();
  app.use(appShellForPageLoads());
  app.get("/page", (req, res) => res.send(wrapWithNavigation("Page", "<p>content</p>", "days")));
  app.get("/fragment", (req, res) => res.send("<p>row</p>"));
  app.get("/data", (req, res) => res.json({ ok: true }));
  app.get("/page-text", (req, res) =>
    res.type("text/plain").send(wrapWithNavigation("Page", "<p>raw</p>", "days")),
  );
  app.post("/page", (req, res) => res.send(wrapWithNavigation("Page", "<p>posted</p>", "days")));
  return app;
}

describe("app shell for direct page loads (#309)", () => {
  const app = createApp();

  it("answers a browser navigation to a page route with the app shell around that page", async () => {
    const res = await request(app).get("/page?month=2026-10").set("Sec-Fetch-Dest", "document");

    expect(res.text).to.match(/^<!doctype html>/i);
    expect(res.text).to.include('<script src="/htmx.min.js"></script>');
    expect(res.text).to.match(/<main id="main">[\s\S]*<p>content<\/p>[\s\S]*<\/main>/);
    expect(res.text).to.not.include("/onboarding/landing");
    expect(res.text).to.not.include("Loading fi-fore");
    expect(res.headers.vary).to.match(/HX-Request/i);
  });

  it("treats an HTML request without fetch metadata (insecure origin) as a navigation", async () => {
    const res = await request(app).get("/page").set("Accept", "text/html,application/xhtml+xml");
    expect(res.text).to.match(/^<!doctype html>/i);
  });

  it("leaves a scripted GET without fetch metadata or an HTML Accept alone", async () => {
    const res = await request(app).get("/page").set("Accept", "*/*");
    expect(res.text).to.include("<p>content</p>");
    expect(res.text).to.not.match(/<!doctype html>/i);
  });

  it("wraps htmx history-restore requests, which htmx swaps into <body> on a cache miss", async () => {
    const res = await request(app)
      .get("/page")
      .set("HX-Request", "true")
      .set("HX-History-Restore-Request", "true");
    expect(res.text).to.match(/<main id="main">[\s\S]*<p>content<\/p>/);
  });

  it("wraps HEAD like GET so headers agree", async () => {
    const head = await request(app).head("/page").set("Sec-Fetch-Dest", "document");
    const get = await request(app).get("/page").set("Sec-Fetch-Dest", "document");
    expect(head.headers["content-length"]).to.equal(get.headers["content-length"]);
  });

  it("leaves a response with an explicit non-HTML type alone", async () => {
    const res = await request(app).get("/page-text").set("Sec-Fetch-Dest", "document");
    expect(res.text).to.include("<p>raw</p>");
    expect(res.headers["content-type"]).to.match(/text\/plain/);
  });

  it("loads each shared page script once per document (#348)", async () => {
    const res = await request(app).get("/page").set("Sec-Fetch-Dest", "document");
    for (const script of ["update-notification.js", "scroll-to-top.js", "local-date.js", "fetch-json.js"]) {
      expect(res.text.split(`src="/${script}"`), script).to.have.length(2);
    }
  });

  it("titles a direct load after its page (#326)", async () => {
    const res = await request(app).get("/page").set("Sec-Fetch-Dest", "document");
    expect(res.text.match(/<title>[^<]*<\/title>/g)).to.deep.equal(["<title>Page - fi-fore</title>"]);
    expect(res.text.indexOf("<title>")).to.be.below(res.text.indexOf("</head>"));
  });

  it("puts the page title after the style blocks, which htmx drops after a leading <title> (#483)", () => {
    const html = wrapWithNavigation("Page", "<p></p>", "days");
    const preamble = html.slice(0, html.indexOf('class="page-container"'));
    expect(preamble.indexOf("<title>")).to.be.above(preamble.lastIndexOf("</style>"));
  });

  it("leaves a <title> inside the page content, which may belong to an inline SVG, in the page", async () => {
    const svgApp = express();
    svgApp.use(appShellForPageLoads());
    svgApp.get("/svg", (req, res) =>
      res.send(wrapWithNavigation("Page", "<svg><title>Bar</title></svg>", "days")),
    );
    const res = await request(svgApp).get("/svg").set("Sec-Fetch-Dest", "document");
    const head = res.text.slice(0, res.text.indexOf("</head>"));
    expect(head.match(/<title>[^<]*<\/title>/g)).to.deep.equal(["<title>Page - fi-fore</title>"]);
    expect(res.text).to.include("<svg><title>Bar</title></svg>");
  });

  it("gives HTMX swaps the page title for htmx to apply (#326)", async () => {
    const res = await request(app).get("/page").set("HX-Request", "true");
    expect(res.text).to.include("<title>Page - fi-fore</title>");
  });

  it("escapes the page title in the tab title and heading", async () => {
    const html = wrapWithNavigation("Scenario: <b>&", "<p></p>", "scenarios");
    expect(html).to.include("<title>Scenario: &lt;b&gt;&amp; - fi-fore</title>");
    expect(html).to.include('<h1 class="app-bar-page" data-testid="page-name">Scenario: &lt;b&gt;&amp;</h1>');
  });

  it("returns the page fragment to HTMX requests", async () => {
    const res = await request(app).get("/page").set("HX-Request", "true");
    expect(res.text).to.include("<p>content</p>");
    expect(res.text).to.not.match(/<!doctype html>/i);
    expect(res.headers.vary).to.match(/HX-Request/i);
  });

  it("returns the page fragment to scripted fetches", async () => {
    const res = await request(app).get("/page").set("Sec-Fetch-Dest", "empty");
    expect(res.text).to.include("<p>content</p>");
  });

  it("wraps the page a plain form post answers with, not a scripted or htmx one", async () => {
    const navigated = await request(app).post("/page").set("Sec-Fetch-Dest", "document");
    expect(navigated.text).to.match(/^<!doctype html>/i);
    expect(navigated.text).to.match(/<main id="main">[\s\S]*<p>posted<\/p>[\s\S]*<\/main>/);

    const scripted = await request(app).post("/page").set("Sec-Fetch-Dest", "empty");
    expect(scripted.text).to.not.match(/<!doctype html>/i);
    const swapped = await request(app).post("/page").set("Accept", "text/html").set("HX-Request", "true");
    expect(swapped.text).to.not.match(/<!doctype html>/i);
  });

  it("leaves non-page responses and requests with no navigation headers alone", async () => {
    expect((await request(app).get("/fragment")).text).to.equal("<p>row</p>");
    expect((await request(app).get("/data")).body).to.deep.equal({ ok: true });
    expect((await request(app).post("/page")).text).to.include("<p>posted</p>");
  });
});
