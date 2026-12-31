const { expect } = require("chai");

let NavigationView;
try {
  NavigationView = require("../../dist/views/NavigationView");
} catch {
  NavigationView = require("../../src/views/NavigationView");
}

const { generateImportWindowPage } = NavigationView;

describe("NavigationView - generateImportWindowPage", () => {
  it("returns a full HTML document with DOCTYPE", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include("<!DOCTYPE html>");
  });

  it("includes <html> and <head> tags", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include("<html");
    expect(html).to.include("<head");
  });

  it("includes htmx script tag", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include("htmx.min.js");
  });

  it("includes div#main as HTMX swap target", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include('id="main"');
  });

  it("does not include main nav-bar", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.not.include('class="nav-bar"');
  });

  it("includes the provided content", () => {
    const html = generateImportWindowPage("Import", "<p>hello world</p>");
    expect(html).to.include("<p>hello world</p>");
  });

  it("includes the title in the page title tag", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include("Import");
    expect(html).to.include("<title");
  });

  it("loads the Undo notice and its fetch helper, for an import's Undo (#1114)", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include('src="/undo-notice.js"');
    expect(html).to.include('src="/fetch-json.js"');
  });

  it("shows the app bar with one h1 and no old header (#2516)", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.include('data-testid="app-bar"');
    expect(html).to.not.include("app-header");
    expect(html.match(/<h1/g)).to.have.lengthOf(1);
  });

  it("keeps the window's brand off the Home link, which would swap Home into the window (#2516)", () => {
    const html = generateImportWindowPage("Import", "<p>content</p>");
    expect(html).to.not.include('href="/home"');
    expect(html).to.not.include('hx-get="/home"');
  });
});
