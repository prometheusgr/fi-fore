const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { localOriginGuard } = require("../../dist/middleware/localOriginGuard");

function buildApp() {
  const app = express();
  let writes = 0;
  app.use(localOriginGuard());
  app.get("/api/thing", (_req, res) => res.send("read"));
  app.post("/api/thing", (_req, res) => {
    writes += 1;
    res.send("written");
  });
  return { app, writes: () => writes };
}

async function withServer(app, run) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    await run(server.address().port, request(server));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("localOriginGuard (#1629)", () => {
  it("serves reads addressed to localhost or 127.0.0.1 on its own port", async () => {
    const { app } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent.get("/api/thing").set("Host", `localhost:${port}`).expect(200, "read");
      await agent.get("/api/thing").set("Host", `127.0.0.1:${port}`).expect(200, "read");
    });
  });

  it("refuses a DNS-rebound Host", async () => {
    const { app } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent.get("/api/thing").set("Host", `evil.example:${port}`).expect(403);
      await agent.get("/api/thing").set("Host", "localhost:1").expect(403);
    });
  });

  it("accepts a same-origin write from the app's own window", async () => {
    const { app, writes } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent
        .post("/api/thing")
        .set("Host", `localhost:${port}`)
        .set("Origin", `http://localhost:${port}`)
        .set("Sec-Fetch-Site", "same-origin")
        .expect(200, "written");
    });
    expect(writes()).to.equal(1);
  });

  it("refuses a cross-site form post and runs no handler", async () => {
    const { app, writes } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent
        .post("/api/thing")
        .set("Host", `localhost:${port}`)
        .set("Origin", "https://evil.example")
        .type("form")
        .send("id=1")
        .expect(403);
      await agent
        .post("/api/thing")
        .set("Host", `localhost:${port}`)
        .set("Origin", "null")
        .expect(403);
      await agent
        .post("/api/thing")
        .set("Host", `localhost:${port}`)
        .set("Sec-Fetch-Site", "cross-site")
        .expect(403);
    });
    expect(writes()).to.equal(0);
  });

  it("refuses an Origin on another local port", async () => {
    const { app } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent
        .post("/api/thing")
        .set("Host", `localhost:${port}`)
        .set("Origin", `http://localhost:${port + 1}`)
        .expect(403);
    });
  });

  it("lets a non-browser local client (no Origin, no fetch metadata) write", async () => {
    const { app } = buildApp();
    await withServer(app, async (port, agent) => {
      await agent.post("/api/thing").set("Host", `127.0.0.1:${port}`).expect(200);
    });
  });
});
