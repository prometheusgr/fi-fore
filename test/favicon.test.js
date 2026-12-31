const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");
const { FAVICON_LINKS } = require("../dist/views/favicon");
const { generateImportWindowPage } = require("../dist/views/NavigationView");
const { renderLoginView } = require("../dist/views/LoginView");
const { renderSetupView } = require("../dist/views/SetupView");

const PUBLIC = path.join(__dirname, "..", "public");

describe("favicon on every page (#1024)", () => {
  it("links same-origin 16px and 32px PNG favicons, no scalable SVG, so a 1x tab gets the pixel-grid 16px art", () => {
    expect(FAVICON_LINKS).to.include('<link rel="icon" href="/favicon-16.png" type="image/png" sizes="16x16">');
    expect(FAVICON_LINKS).to.include('<link rel="icon" href="/favicon.png" type="image/png" sizes="32x32">');
    expect(FAVICON_LINKS).to.not.include("favicon.svg");
    expect(FAVICON_LINKS).to.not.match(/https?:/);
  });

  const heads = {
    "app shell (public/index.html)": () => fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8"),
    "import window": () => generateImportWindowPage("Import", "<p>x</p>"),
    "server-mode login": () => renderLoginView({}),
    "server-mode setup": () => renderSetupView({}),
  };

  for (const [name, render] of Object.entries(heads)) {
    it(`${name} carries the favicon links in its <head>`, () => {
      const head = render().split("</head>")[0];
      expect(head).to.include(FAVICON_LINKS);
    });
  }

  describe("static serving", () => {
    const app = express();
    app.use(express.static(PUBLIC));

    const cases = [
      ["/favicon.svg", /^image\/svg\+xml/],
      ["/favicon.png", /^image\/png/],
      ["/favicon-16.png", /^image\/png/],
      ["/favicon.ico", /^image\/(x-icon|vnd\.microsoft\.icon)/],
    ];
    for (const [url, type] of cases) {
      it(`serves ${url} with its image content type`, async () => {
        const res = await request(app).get(url).expect(200);
        expect(res.headers["content-type"]).to.match(type);
      });
    }
  });
});

describe("viewport meta on every full page (#2587)", () => {
  const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1';
  const pages = {
    "app shell (public/index.html)": () => fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8"),
    "import window": () => generateImportWindowPage("Import", "<p>x</p>"),
    "server-mode login": () => renderLoginView({}),
    "server-mode setup": () => renderSetupView({}),
  };

  for (const [name, render] of Object.entries(pages)) {
    it(`${name} sets a device-width viewport without blocking zoom`, () => {
      const head = render().split("</head>")[0];
      expect(head).to.include(VIEWPORT);
      expect(head).to.not.match(/maximum-scale|user-scalable/);
    });
  }
});
