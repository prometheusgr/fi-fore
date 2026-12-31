const { expect } = require("chai");
const http = require("node:http");
const { bindHost } = require("../../dist/config/bindHost");

describe("bindHost (#1628)", () => {
  it("binds the desktop server to loopback when HOST is unset", () => {
    expect(bindHost({}, false)).to.equal("127.0.0.1");
  });

  it("keeps server mode on every interface when HOST is unset", () => {
    expect(bindHost({}, true)).to.equal(undefined);
  });

  it("honours an explicit HOST in either mode", () => {
    expect(bindHost({ HOST: "0.0.0.0" }, false)).to.equal("0.0.0.0");
    expect(bindHost({ HOST: "10.0.0.5" }, true)).to.equal("10.0.0.5");
  });

  it("a desktop listener is reachable only on 127.0.0.1", async () => {
    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, bindHost({}, false), resolve));
    try {
      expect(server.address().address).to.equal("127.0.0.1");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
