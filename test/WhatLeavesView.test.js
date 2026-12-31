const { expect } = require("chai");
const { renderWhatLeavesView } = require("../dist/views/WhatLeavesView");

describe("What leaves this machine page", () => {
  it("lists the update check on desktop and says it carries no household data", () => {
    const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false });
    expect(html).to.include('data-testid="destination-update-check"');
    expect(html).to.include("prometheusgr.github.io");
    expect(html).to.include("no household data");
  });

  it("says the update check carries no install ID, only the OS release file name and the IP address", () => {
    const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false });
    expect(html).to.include("No install ID");
    expect(html).to.include("latest.yml");
    expect(html).to.include("system language");
    expect(html).to.include("IP address");
  });

  it("names the hosts a check and a download really reach, and who counts downloads", () => {
    const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false });
    expect(html).to.include("fi-fore.com");
    expect(html).to.include('data-testid="destination-update-download"');
    expect(html).to.include("release-assets.githubusercontent.com");
    expect(html).to.include("counts downloads; fi-fore does not read that count");
  });

  it("lists SimpleFIN only when a bank is connected", () => {
    expect(renderWhatLeavesView({ desktop: true, simpleFinConnected: false })).to.not.include('data-testid="destination-simplefin"');
    expect(renderWhatLeavesView({ desktop: true, simpleFinConnected: true })).to.include('data-testid="destination-simplefin"');
  });

  it("drops the desktop-only destinations on a self-hosted server", () => {
    const html = renderWhatLeavesView({ desktop: false, simpleFinConnected: false });
    expect(html).to.not.include('data-testid="destination-update-check"');
    expect(html).to.include('data-testid="destinations-none"');
  });

  it("states the tier: Can't read it", () => {
    const html = renderWhatLeavesView({ desktop: true, simpleFinConnected: false });
    expect(html).to.include('data-testid="privacy-tier"');
    expect(html).to.include("Can't read it");
  });
});

describe("What leaves this machine page: what you take out (#1898)", () => {
  for (const desktop of [true, false]) {
    it(`lists the ratio image beside backup and export${desktop ? "" : " on a server too"}`, () => {
      const html = renderWhatLeavesView({ desktop, simpleFinConnected: false });
      const section = html.slice(html.indexOf('data-testid="take-out"'));

      expect(section).to.include("What you take out");
      expect(section).to.include('data-testid="take-out-backup"');
      expect(section).to.include('data-testid="take-out-export"');
      expect(section).to.include('data-testid="take-out-ratio-image"');
      expect(section).to.include("Ratio image");
      expect(section).to.include("no amounts");
    });
  }
});

describe("What leaves this machine page: bank sites", () => {
  it("says the bank browser talks to the bank, on desktop only", () => {
    expect(renderWhatLeavesView({ desktop: true, simpleFinConnected: false })).to.include('data-testid="bank-sites-note"');
    expect(renderWhatLeavesView({ desktop: false, simpleFinConnected: false })).to.not.include('data-testid="bank-sites-note"');
  });
});
