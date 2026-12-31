/** The start page and How fi-fore works (#2298): explore first, the weekly loop, 50/30/20, then the household's own data. */
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderStartPage, renderHowItWorksPage } = require("../../dist/views/HowItWorksView");
const { TAGLINE } = require("../../dist/models/Brand");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

const doc = (html) => new JSDOM(html, { url: "http://localhost/" }).window.document;
const byId = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const headings = (root) => [...root.querySelectorAll(".how h2")].map((h) => h.textContent.trim());

describe("Start page (#2298)", () => {
  const page = doc(renderStartPage({ hasAccounts: false, onServer: false }));

  it("has one h1, the tagline, then what fi-fore does", () => {
    const h1s = [...page.querySelectorAll("h1")];
    expect(h1s.map((h) => h.textContent.trim())).to.deep.equal([TAGLINE]);
    expect(byId(page, "start-lede").textContent).to.include("checks it against what you planned");
  });

  it("explains itself in the order the owner picked, exploring first", () => {
    expect(headings(page)).to.deep.equal([
      "Explore first, with a made-up household",
      "How it works",
      "What 50/30/20 means",
      "Good to know",
      "Ready to use your own data?",
      "Your first week",
    ]);
  });

  it("opens the sample from its only primary button", () => {
    const primary = [...page.querySelectorAll(".how .btn-primary")];
    expect(primary.map((b) => b.textContent.trim())).to.deep.equal(["Explore the sample"]);
    expect(primary[0].closest("form").getAttribute("action")).to.equal("/api/sample/open");
    expect(primary[0].closest("form").getAttribute("method").toUpperCase()).to.equal("POST");
    expect(byId(page, "first-run-sample").textContent).to.include("before you link a bank or pay for anything");
  });

  it("draws the four steps, each with a text alternative, and says the check-in repeats weekly", () => {
    const steps = [...byId(page, "how-steps").querySelectorAll("li")];
    expect(steps.map((s) => s.querySelector("h3").textContent.trim())).to.deep.equal([
      "1. Charges come in",
      "2. Make a plan",
      "3. Check in",
      "4. See ahead",
    ]);
    for (const step of steps) expect(step.querySelector('svg[role="img"]').getAttribute("aria-label")).to.match(/\w+ \w+/);
    expect(byId(page, "how-repeat").textContent).to.include("New charges come in each week, and you check in again.");
  });

  it("teaches planning from a charge that repeats, not from a spreadsheet", () => {
    expect(byId(page, "how-steps").querySelectorAll("li")[1].textContent).to.include("Pick a charge that repeats, such as rent, and say how often.");
    expect(byId(page, "how-first-week").textContent).to.include("Pick a charge that repeats, such as rent, and choose Create plan item.");
  });

  it("fetches nothing to draw: no image, script or outside address in the art", () => {
    const html = renderStartPage({ hasAccounts: false, onServer: false });
    expect(html).to.not.match(/<img[^>]*src="(?!\/favicon\.svg)/);
    expect(html).to.not.match(/https?:\/\//);
  });

  it("labels each bucket and gives it its bucket colour", () => {
    const parts = byId(page, "how-ratio");
    for (const [name, share] of [["needs", 50], ["wants", 30], ["savings", 20]]) {
      const heading = byId(parts, `how-bucket-${name}`).querySelector("h3");
      expect(heading.textContent.toLowerCase()).to.equal(`${name}, ${share}%`);
      expect(heading.getAttribute("style")).to.include(`var(--${name})`);
    }
  });

  it("says who can read the data in the words of the privacy promise, linking What leaves this machine", () => {
    const card = byId(page, "how-who-can-read");
    expect(card.textContent).to.include("stays on hardware you own. There is no copy at fi-fore, so nobody there can read it.");
    expect(byId(page, "first-run-what-leaves").getAttribute("href")).to.equal("/api/what-leaves");
  });

  it("offers SimpleFIN with its price and CSV as the way in for other banks, each with what to have ready", () => {
    expect(byId(page, "first-run-connect-link").getAttribute("href")).to.equal("/first-run/connect");
    expect(byId(page, "first-run-csv-link").getAttribute("href")).to.equal("/first-run/csv");
    const own = byId(page, "how-own-data").textContent;
    expect(own).to.include("about $15/yr, paid to them");
    expect(own).to.include("Bank not on SimpleFIN? Use a CSV");
    expect(own.match(/Have ready:/g)).to.have.length(2);
  });

  it("keeps the ways out: the plan import, Skip for now and where to find this page again", () => {
    expect(byId(page, "first-run-plan-import-link").getAttribute("href")).to.equal("/api/forecasts/import?from=first-run");
    expect(byId(page, "first-run-skip").closest("form").getAttribute("action")).to.equal("/first-run/skip");
    expect(byId(page, "how-find-again").textContent).to.include("How fi-fore works");
    expect(renderStartPage({ hasAccounts: false, onServer: false })).to.not.include("/onboarding");
  });

  it("hides the accounts panel only while the household has no accounts", () => {
    expect(page.querySelector(".how").hasAttribute("data-no-accounts")).to.equal(true);
    expect(doc(renderStartPage({ hasAccounts: true, onServer: false })).querySelector(".how").hasAttribute("data-no-accounts")).to.equal(false);
  });

  it("keeps to the voice and has no inline handlers", () => {
    const html = renderStartPage({ hasAccounts: false, onServer: false });
    expect(findVoiceBreaches(page.querySelector(".how").textContent)).to.deep.equal([]);
    expect(html).to.not.match(/\son(click|change|submit)=/);
  });
});

describe("How fi-fore works, opened again (#2298)", () => {
  const settled = { onboarded: true, inSample: false, hasAccounts: true, simpleFinConnected: false, onServer: false };
  const show = (changes = {}) => doc(renderHowItWorksPage({ ...settled, ...changes }));
  const page = show();

  it("is named in the app bar, with the same explanation and no first-run steps", () => {
    expect([...page.querySelectorAll("h1")].map((h) => h.textContent.trim())).to.deep.equal(["How fi-fore works"]);
    expect(headings(page)).to.deep.equal([
      "Practice on a made-up household",
      "How it works",
      "What 50/30/20 means",
      "Good to know",
      "Add another bank",
    ]);
    expect(byId(page, "first-run-skip")).to.equal(null);
    expect(byId(page, "first-run-plan-import-link")).to.equal(null);
  });

  it("links to Import, never to first run, once first run is done", () => {
    expect(byId(page, "how-connect-link").getAttribute("href")).to.equal("/api/import?option=sync");
    expect(byId(page, "how-csv-link").getAttribute("href")).to.equal("/api/import");
    expect(page.querySelector('a[href^="/first-run"]')).to.equal(null);
  });

  it("shown once after the update, says so and leads Home from both ends (#2299)", () => {
    const once = show({ isNew: true });
    expect([...once.querySelectorAll("h1")].map((h) => h.textContent.trim())).to.deep.equal(["How fi-fore works, on one page"]);
    expect(byId(once, "how-new").textContent).to.include("New in this version. Your data and settings are as you left them.");
    const primary = [...once.querySelectorAll(".how .btn-primary")];
    expect(primary.map((b) => [b.textContent.trim(), b.getAttribute("href")])).to.deep.equal([["Go to Home", "/home"], ["Go to Home", "/home"]]);
    expect(byId(once, "first-run-sample").querySelector("button").className).to.equal("btn btn-secondary");
    expect(byId(once, "how-first-week")).to.equal(null);
    expect(findVoiceBreaches(once.querySelector(".how").textContent)).to.deep.equal([]);
    expect(byId(page, "how-new")).to.equal(null);
  });

  it("points a household still in first run back to the first-run screens", () => {
    const early = show({ onboarded: false, hasAccounts: false });
    expect(byId(early, "first-run-connect-link").getAttribute("href")).to.equal("/first-run/connect");
    expect(headings(early)).to.include("Ready to use your own data?");
  });

  it("explains only, inside the sample: no second sample, and no bank to add to it by mistake", () => {
    const inSample = show({ inSample: true });
    expect(byId(inSample, "first-run-sample")).to.equal(null);
    expect(byId(inSample, "how-own-data")).to.equal(null);
    expect(headings(inSample)).to.deep.equal(["How it works", "What 50/30/20 means", "Good to know"]);
  });

  it("keeps the newcomer's words after Skip for now, with the Import links", () => {
    const skipped = show({ hasAccounts: false });
    expect(headings(skipped)[0]).to.equal("Explore first, with a made-up household");
    expect(headings(skipped)).to.include("Ready to use your own data?");
    expect(byId(skipped, "how-csv-link").getAttribute("href")).to.equal("/api/import");
  });

  it("asks a connected household for no new token, and opens Manage accounts", () => {
    const connected = show({ simpleFinConnected: true });
    expect(byId(connected, "how-connect-link").getAttribute("href")).to.equal("/api/live-connections?manage=accounts");
    expect(byId(connected, "how-own-data").textContent).to.not.include("token");
  });

  it("sends a connection left half finished back to its own first-run step", () => {
    const halfway = show({ onboarded: false, hasAccounts: false, simpleFinConnected: true });
    expect(byId(halfway, "first-run-connect-link").getAttribute("href")).to.equal("/first-run/connect");
    expect(byId(halfway, "how-own-data").textContent).to.include("Finish linking your banks");
    expect(byId(halfway, "how-own-data").textContent).to.not.include("token");
  });

  it("claims 'this computer' only on the desktop", () => {
    expect(byId(page, "first-run-promise").textContent).to.include("On this computer only.");
    const onServer = [show({ onServer: true }), doc(renderStartPage({ hasAccounts: false, onServer: true }))];
    for (const served of onServer) {
      expect(byId(served, "first-run-promise").textContent).to.equal("Only on your household's own server. No tracking.");
    }
  });
});
