const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { OUTBOUND_DESTINATIONS, isListedHost } = require("../dist/config/outboundDestinations");
const { isSimpleFinUrl } = require("../dist/adapters/SimpleFinClient");
const { absolutizeManifest } = require("../scripts/absolutize-update-manifests");

const ROOT = path.join(__dirname, "..");
// Hosts that appear in source but are never requested by the app: links the user opens in their own browser, and placeholder text.
const NOT_REQUESTED = new Map([
  ["www.mybank.com", "placeholder in the bank URL field"],
  ["www.w3.org", "SVG namespace"],
  ["www.zillow.com", "lookup link on an owned home, opened by the browser (#2693)"],
  ["www.kbb.com", "lookup link on an owned car, opened by the browser (#2694)"],
  ["www.edmunds.com", "lookup link on an owned car, opened by the browser (#2694)"],
  ["schemas.openxmlformats.org", "Office Open XML namespaces in the Excel export (#1302)"],
]);
const RELEASE_MANIFEST = `version: 0.8.0
files:
  - url: fi-fore-0.8.0.exe
    sha512: abc==
    size: 102054999
path: fi-fore-0.8.0.exe
sha512: abc==
releaseDate: '2026-10-19T04:19:55.693Z'
`;
const LOCAL = new Set(["localhost", "127.0.0.1"]);

function sourceFiles(dir, ext) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full, ext);
    return ext.some((e) => entry.name.endsWith(e)) ? [full] : [];
  });
}

function hostsIn(text) {
  return [...text.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)].map((m) => m[1].toLowerCase());
}

describe("What leaves this machine: the destination list", () => {
  it("names every host production code can reach", () => {
    const files = [
      ...sourceFiles(path.join(ROOT, "src"), [".ts"]),
      ...sourceFiles(path.join(ROOT, "public"), [".js"]).filter((f) => !/htmx\.min\.js$|chart\.js$/.test(f)),
    ];
    const unlisted = [];
    for (const file of files) {
      for (const host of hostsIn(fs.readFileSync(file, "utf8"))) {
        if (LOCAL.has(host) || NOT_REQUESTED.has(host) || isListedHost(host)) continue;
        unlisted.push(`${path.relative(ROOT, file)}: ${host}`);
      }
    }
    expect(unlisted, "add the host to OUTBOUND_DESTINATIONS or, if it is never requested, to NOT_REQUESTED").to.deep.equal([]);
  });

  it("lists the update feed the packaged app checks", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    for (const feed of pkg.build.publish) {
      expect(isListedHost(new URL(feed.url).hostname), feed.url).to.equal(true);
    }
  });

  it("lists the feed host, the host it redirects to and the download hosts", () => {
    const hosts = OUTBOUND_DESTINATIONS.flatMap((d) => [d.host, ...(d.otherHosts ?? [])]);
    for (const host of ["fi-fore.com", "prometheusgr.github.io", "github.com", "release-assets.githubusercontent.com"]) {
      expect(hosts, host).to.include(host);
    }
    expect(OUTBOUND_DESTINATIONS.find((d) => d.id === "update-download").condition).to.equal("desktop");
  });

  it("lists every host in the update manifest the release publishes", () => {
    const manifest = absolutizeManifest(RELEASE_MANIFEST, "v0.8.0");
    const urls = [...manifest.matchAll(/(?:url|path): (https?:\/\/\S+)/g)].map((m) => new URL(m[1]).hostname);
    expect(urls.length).to.be.greaterThan(0);
    for (const host of urls) expect(isListedHost(host), host).to.equal(true);
  });

  it("lists every host the SimpleFIN client will call, and no other", () => {
    expect(isSimpleFinUrl(new URL("https://beta-bridge.simplefin.org/simplefin/accounts"))).to.equal(true);
    expect(isListedHost("beta-bridge.simplefin.org")).to.equal(true);
    expect(isSimpleFinUrl(new URL("https://simplefin.example.com/"))).to.equal(false);
  });

  it("has no AI or telemetry destination, because there is none", () => {
    const text = JSON.stringify(OUTBOUND_DESTINATIONS).toLowerCase();
    for (const word of ["telemetry", "analytics", "openai", "anthropic", "sentry"]) {
      expect(text, word).to.not.include(word);
    }
  });
});
