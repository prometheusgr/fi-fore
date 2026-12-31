const fs = require("fs");
const path = require("path");
const { expect } = require("chai");

describe("What leaves this machine route", () => {
  const sandbox = path.join(process.cwd(), "test", "data", `what-leaves-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let previous;
  let server;
  let base;

  before(async () => {
    fs.mkdirSync(sandbox, { recursive: true });
    previous = { NODE_ENV: process.env.NODE_ENV, TEST_DB_PATH: process.env.TEST_DB_PATH };
    process.env.NODE_ENV = "test";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    const { app } = require("../dist/server");
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.close();
    await require("../dist/database/DatabaseManager").DatabaseManager.closeAll();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  const get = async (urlPath) => (await fetch(`${base}${urlPath}`, { headers: { "HX-Request": "true" } })).text();

  it("is linked from Setup", async () => {
    expect(await get("/api/setup")).to.include('href="/api/what-leaves"');
  });

  it("lists the update check and, with no bank connected, not SimpleFIN", async () => {
    const html = await get("/api/what-leaves");
    expect(html).to.include('data-testid="destination-update-check"');
    expect(html).to.not.include('data-testid="destination-simplefin"');
  });
});
