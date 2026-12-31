const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");

// #1642: one fetchJson for browser controllers, with one error shape.

function loadFetchJson() {
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { runScripts: "dangerously", url: "http://localhost/" });
  dom.window.fetch = async () => {};
  const fetchStub = sinon.stub(dom.window, "fetch");
  const script = dom.window.document.createElement("script");
  script.textContent = fs.readFileSync(path.join(__dirname, "..", "public", "fetch-json.js"), "utf8");
  dom.window.document.body.appendChild(script);
  return { window: dom.window, fetchStub };
}

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err.message;
  }
  throw new Error("expected a rejection");
}

describe("fetchJson (#1642)", () => {
  it("resolves with the parsed body on success", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.resolves(jsonResponse(200, { success: true, data: { n: 1 } }));
    expect(await window.fetchJson("/api/x")).to.deep.equal({ success: true, data: { n: 1 } });
  });

  it("rejects with the API's error.message", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.resolves(jsonResponse(400, { success: false, error: { message: "Bad month" } }));
    expect(await rejection(window.fetchJson("/api/x"))).to.equal("Bad month");
  });

  it("keeps the API's error code and the status on the rejection (#1373)", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.resolves(jsonResponse(400, { success: false, error: { message: "Enter it", code: "BACKUP_PASSPHRASE_REQUIRED" } }));
    const err = await window.fetchJson("/api/x").catch((e) => e);
    expect(err.code).to.equal("BACKUP_PASSPHRASE_REQUIRED");
    expect(err.status).to.equal(400);
  });

  it("rejects with the status when the server answers HTML", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.resolves(new Response("<html></html>", { status: 502, statusText: "Bad Gateway", headers: { "Content-Type": "text/html" } }));
    expect(await rejection(window.fetchJson("/api/x"))).to.equal("server returned 502 Bad Gateway");
  });

  it("rejects readably when the server can't be reached", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.rejects(new TypeError("Failed to fetch"));
    expect(await rejection(window.fetchJson("/api/x"))).to.equal("couldn't reach the server");
  });

  it("sends a string body as JSON unless the caller set a content type", async () => {
    const { window, fetchStub } = loadFetchJson();
    fetchStub.callsFake(async () => jsonResponse(200, { success: true }));
    await window.fetchJson("/api/x", { method: "POST", body: "{}" });
    expect(fetchStub.firstCall.args[1].headers["Content-Type"]).to.equal("application/json");

    await window.fetchJson("/api/x", { method: "POST", body: "a=1", headers: { "Content-Type": "text/plain" } });
    expect(fetchStub.secondCall.args[1].headers["Content-Type"]).to.equal("text/plain");
  });
});
