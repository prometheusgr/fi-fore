const { expect } = require("chai");
const { resolveReconnectUrl, SIMPLEFIN_BRIDGE_URL } = require("../dist/adapters/SimpleFinReconnect");

describe("resolveReconnectUrl (#741)", () => {
  const ORG = "https://www.firstbank.example/login";
  const SFIN = "https://beta-bridge.simplefin.org/connect/abc";

  it("prefers sfin_url, then org_url, then the Bridge root", () => {
    expect(resolveReconnectUrl({ sfin_url: SFIN, org_url: ORG })).to.equal(SFIN);
    expect(resolveReconnectUrl({ sfin_url: null, org_url: ORG })).to.equal(ORG);
    expect(resolveReconnectUrl({ sfin_url: null, org_url: null })).to.equal(SIMPLEFIN_BRIDGE_URL);
    expect(resolveReconnectUrl({})).to.equal("https://bridge.simplefin.org/");
  });

  it("never uses a non-https org_url", () => {
    for (const bad of ["http://bank.example/", "javascript:alert(1)", "data:text/html,x", "//bank.example/", "not a url", ""]) {
      expect(resolveReconnectUrl({ org_url: bad }), bad).to.equal(SIMPLEFIN_BRIDGE_URL);
    }
  });

  it("falls past a sfin_url that isn't on a SimpleFIN host", () => {
    expect(resolveReconnectUrl({ sfin_url: "https://evil.example/", org_url: ORG })).to.equal(ORG);
    expect(resolveReconnectUrl({ sfin_url: "http://bridge.simplefin.org/", org_url: null })).to.equal(SIMPLEFIN_BRIDGE_URL);
  });

  it("rejects an org_url that carries credentials", () => {
    expect(resolveReconnectUrl({ org_url: "https://user:pw@bank.example/" })).to.equal(SIMPLEFIN_BRIDGE_URL);
  });
});
