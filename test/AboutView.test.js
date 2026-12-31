const { expect } = require("chai");
const { renderAboutView } = require("../dist/views/AboutView");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");

describe("About page (#1867)", () => {
  const html = renderAboutView({ version: "1.4.0", system: "Windows_NT 10.0.26300 x64" });

  it("shows the version", () => {
    expect(html).to.include("1.4.0");
  });

  it("shows the copyright under the version (#2622)", () => {
    expect(html).to.match(/data-testid="about-version"[^>]*>Version 1\.4\.0<\/p>\s*<p[^>]*data-testid="about-copyright"[^>]*>© 2026 fi-fore<\/p>/);
  });

  it("carries the tagline and the BRAND.md descriptor above the version (#2170)", () => {
    const { TAGLINE, DESCRIPTOR } = require("../dist/models/Brand");
    expect(TAGLINE).to.equal("Your money plan for tomorrow, checked against today.");
    expect(DESCRIPTOR).to.equal("Needs, wants, savings: your 50/30/20 split, on the plan and the actuals.");
    expect(html).to.match(/data-testid="about-tagline"[^>]*>Your money plan for tomorrow, checked against today\.<\/p>\s*<p[^>]*data-testid="brand-descriptor"[^>]*>Needs, wants, savings: your 50\/30\/20 split, on the plan and the actuals\.<\/p>\s*<p[^>]*data-testid="about-version"/);
  });

  it("offers Request a feature or report a problem as a mailto link to the one address", () => {
    expect(html).to.match(/<a [^>]*href="mailto:alex@fi-fore\.com\?[^"]*"[^>]*data-testid="request-link"[^>]*>Request a feature or report a problem<\/a>/);
  });

  it("says why we ask instead of watch, and who carries the mail", () => {
    expect(html).to.include("doesn't watch what you do");
    expect(html).to.include("What you ask for helps decide what we work on next");
    expect(html).to.not.match(/police|creepy|only when someone asks/);
    expect(html).to.include("Cloudflare");
    expect(html).to.not.include("<script");
  });

  it("keeps to the voice: no prescribing, ranking or shaming", () => {
    expect(findVoiceBreaches(html.replace(/<[^>]+>/g, " "))).to.deep.equal([]);
  });

  it("links How fi-fore works (#2298)", () => {
    expect(html).to.match(/<a [^>]*href="\/api\/how-it-works"[^>]*data-testid="about-how-it-works"[^>]*>How fi-fore works<\/a>/);
  });

  it("names the license and links What leaves this machine (#1457)", () => {
    expect(html).to.match(/data-testid="about-license"[\s\S]*AGPL-3\.0/);
    expect(html).to.match(/<a [^>]*href="\/api\/what-leaves"[^>]*data-testid="about-what-leaves"[^>]*>What leaves this machine<\/a>/);
  });

  it("says the source and trademark policy come when the repository opens, with no outside link", () => {
    expect(html).to.include("repository opens");
    expect(html).to.not.match(/href="https?:/);
  });

  it("puts the system in the mail on desktop and leaves it out on a server", () => {
    expect(decodeURIComponent(html)).to.include("Windows_NT 10.0.26300 x64");
    expect(decodeURIComponent(renderAboutView({ version: "1.4.0" }))).to.not.include("Windows_NT");
  });
});
