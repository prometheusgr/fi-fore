const { expect } = require("chai");
const { updateActionLink } = require("../../dist/views/components/AccountUpdateAction");

describe("updateActionLink: where each account's update action leads (#2395)", () => {
  it("sends Open bank site to the download option with that account named", () => {
    expect(updateActionLink("bank-site", 7)).to.include({ url: "/api/import?option=download&account=7", label: "Open bank site" });
    expect(updateActionLink("bank-site", 8).url).to.equal("/api/import?option=download&account=8");
  });

  it("leaves the other actions where they were", () => {
    expect(updateActionLink("import-csv", 7).url).to.equal("/api/import?option=csv&select=7");
    expect(updateActionLink("sync", 7).url).to.equal("/api/import");
    expect(updateActionLink("reconnect", 7).url).to.equal("/api/live-connections");
  });

  it("names the Import window page each hub action opens on desktop (#2396)", () => {
    expect(updateActionLink("sync", 7).importWindowUrl).to.equal("/api/import?standalone=true");
    expect(updateActionLink("import-csv", 7).importWindowUrl).to.equal("/api/import?standalone=true&option=csv&select=7");
    expect(updateActionLink("bank-site", 7).importWindowUrl).to.equal("/api/import?standalone=true&option=download&account=7");
    expect(updateActionLink("reconnect", 7).importWindowUrl).to.equal(undefined);
  });

  it("holds Sync back while the sync window is closed, and only Sync (#2396)", () => {
    expect(updateActionLink("sync", 7, 22)).to.include({ label: "SimpleFIN sync in 22h", waitHours: 22 });
    expect(updateActionLink("sync", 7, 0)).to.include({ label: "Sync with SimpleFIN", waitHours: 0 });
    for (const action of ["import-csv", "bank-site", "reconnect"]) {
      expect(updateActionLink(action, 7, 22).waitHours, action).to.equal(0);
    }
  });
});
