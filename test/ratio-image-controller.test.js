const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

// #1898: the Ratio image is made in the browser; the PNG keeps only the chunks that hold its pixels.

const controllerSource = fs.readFileSync(path.join(__dirname, "../public/ratio-image-controller.js"), "utf8");

function loadController() {
  const dom = new JSDOM("<!DOCTYPE html><body></body>", { url: "http://localhost/", runScripts: "outside-only" });
  dom.window.eval(controllerSource);
  return dom.window.RatioImageController;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function chunk(type, data) {
  const length = [24, 16, 8, 0].map((shift) => (data.length >>> shift) & 0xff);
  return [...length, ...Buffer.from(type, "latin1"), ...data, 1, 2, 3, 4];
}

function chunkTypes(bytes) {
  const types = [];
  for (let at = 8; at < bytes.length; ) {
    const length = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    types.push(String.fromCharCode(...bytes.slice(at + 4, at + 8)));
    at += 12 + length;
  }
  return types;
}

describe("ratio image controller (#1898)", () => {
  it("strips every chunk but the image's own: no text, time, profile or physical-size metadata", () => {
    const ihdr = chunk("IHDR", [0, 0, 4, 176, 0, 0, 2, 118, 8, 6, 0, 0, 0]);
    const idat = chunk("IDAT", [120, 156, 1, 2, 3]);
    const iend = chunk("IEND", []);
    const png = Uint8Array.from([
      ...SIGNATURE,
      ...ihdr,
      ...chunk("tEXt", [...Buffer.from("Author\0Household", "latin1")]),
      ...chunk("iCCP", [1, 2, 3]),
      ...chunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
      ...chunk("tIME", [7, 234, 11, 27, 1, 2, 3]),
      ...idat,
      ...chunk("iTXt", [...Buffer.from("Comment\0\0\0\0\0hi", "latin1")]),
      ...iend,
    ]);

    const stripped = loadController().stripPngMetadata(png);

    expect(chunkTypes(stripped)).to.deep.equal(["IHDR", "IDAT", "IEND"]);
    expect([...stripped]).to.deep.equal([...SIGNATURE, ...ihdr, ...idat, ...iend]);
  });

  it("makes the image without waiting on the browser's idle time, which a busy machine may not give (#2436)", async () => {
    const controller = loadController();
    const window = controller.constructor.constructor("return this")();
    const ihdr = chunk("IHDR", [0, 0, 4, 176, 0, 0, 2, 118, 8, 6, 0, 0, 0]);
    const iend = chunk("IEND", []);
    const png = Uint8Array.from([...SIGNATURE, ...ihdr, ...chunk("tEXt", [65]), ...iend]);
    const canvas = {
      getContext: () => ({}),
      toBlob: () => {},
      toDataURL: (type) => `data:${type};base64,${Buffer.from(png).toString("base64")}`,
    };
    const createElement = window.document.createElement.bind(window.document);
    window.document.createElement = (tag) => (tag === "canvas" ? canvas : createElement(tag));

    const blob = await Promise.race([
      controller.render({ width: 1200, height: 630, ops: [] }),
      new Promise((resolve) => setTimeout(() => resolve("timed out"), 500)),
    ]);

    expect(blob).to.not.equal("timed out");
    expect(blob.type).to.equal("image/png");
    const bytes = await new Promise((resolve) => {
      const reader = new window.FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.readAsArrayBuffer(blob);
    });
    expect([...bytes]).to.deep.equal([...SIGNATURE, ...ihdr, ...iend]);
  });

  it("asks no host for anything: no fetch, XHR, beacon, socket or htmx request", () => {
    expect(controllerSource).to.not.match(/fetch\(|fetchJson|XMLHttpRequest|sendBeacon|WebSocket|EventSource|htmx\.ajax|https?:\/\//);
  });
});
