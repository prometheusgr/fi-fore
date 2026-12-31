const { expect } = require("chai");
const util = require("util");
const {
  SimpleFinClient,
  MAX_REQUEST_DAYS,
  SimpleFinTokenMalformedError,
  SimpleFinForbiddenError,
  SimpleFinPaymentRequiredError,
  SimpleFinNetworkError,
  SimpleFinResponseError,
  SIMPLEFIN_REQUEST_TIMEOUT_MS,
} = require("../dist/adapters/SimpleFinClient");

const CLAIM_URL = "https://bridge.simplefin.org/simplefin/claim/demo-claim";
const SETUP_TOKEN = Buffer.from(CLAIM_URL).toString("base64");
const ACCESS_URL = "https://user123:pass456@bridge.simplefin.org/simplefin";
const DAY = 86400;

function response(status, body) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

/** A fetch stub that records each call and answers from `respond`. */
function fakeFetch(respond) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init);
  };
  return { fetch, calls };
}

async function caught(promise) {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}

function expectNoAccessUrl(text) {
  expect(text).not.to.contain("pass456");
  expect(text).not.to.contain("user123");
}

describe("SimpleFinClient", () => {
  it("names its per-request limit", () => {
    expect(MAX_REQUEST_DAYS).to.equal(45);
  });

  describe("claim", () => {
    it("POSTs to the decoded claim URL and returns the Access URL", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, ACCESS_URL));
      const accessUrl = await SimpleFinClient.claim(` ${SETUP_TOKEN}\n`, fetch);

      expect(accessUrl).to.equal(ACCESS_URL);
      expect(calls).to.have.length(1);
      expect(calls[0].url).to.equal(CLAIM_URL);
      expect(calls[0].init.method).to.equal("POST");
    });

    it("rejects a token that doesn't decode to an https URL, without calling SimpleFIN", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, ACCESS_URL));
      const tokens = [
        "not a token",
        Buffer.from("http://insecure.example/claim").toString("base64"),
        // Only SimpleFIN's own hosts: a token must not make the server POST anywhere else.
        Buffer.from("https://10.0.0.5/admin/reset").toString("base64"),
        Buffer.from("https://simplefin.org.evil.example/claim").toString("base64"),
        "",
      ];
      for (const token of tokens) {
        const err = await caught(SimpleFinClient.claim(token, fetch));
        expect(err).to.be.instanceOf(SimpleFinTokenMalformedError);
        expect(err.message).to.equal("That isn't a SimpleFIN setup token. Copy it again from SimpleFIN Bridge.");
      }
      expect(calls).to.have.length(0);
    });

    it("reports a 403 as a used or unknown token", async () => {
      const { fetch } = fakeFetch(() => response(403, "Forbidden"));
      const err = await caught(SimpleFinClient.claim(SETUP_TOKEN, fetch));
      expect(err).to.be.instanceOf(SimpleFinForbiddenError);
      expect(err.message).to.equal(
        "SimpleFIN didn't accept this token. Each token works once — create a new one.",
      );
    });

    it("reports a network failure", async () => {
      const err = await caught(
        SimpleFinClient.claim(SETUP_TOKEN, async () => {
          throw new TypeError("fetch failed");
        }),
      );
      expect(err).to.be.instanceOf(SimpleFinNetworkError);
      expect(err.message).to.equal("Couldn't reach SimpleFIN. Your token may not have been used — try again.");
    });

    it("rejects a claim response that isn't an Access URL, without echoing it", async () => {
      const { fetch } = fakeFetch(() => response(200, "https://bridge.simplefin.org/no-credentials"));
      const err = await caught(SimpleFinClient.claim(SETUP_TOKEN, fetch));
      expect(err).to.be.instanceOf(SimpleFinResponseError);
      expect(err.message).not.to.contain("bridge.simplefin.org");
    });
  });

  describe("fetchAccounts", () => {
    const accountSet = (overrides = {}) => ({ errlist: [], connections: [], accounts: [], ...overrides });

    it("sends the credentials as a Basic auth header, not in the URL, with version=2", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, accountSet()));
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      await client.fetchAccounts(new Date(end.getTime() - 10 * DAY * 1000), end);

      expect(calls).to.have.length(1);
      const url = new URL(calls[0].url);
      expect(url.origin + url.pathname).to.equal("https://bridge.simplefin.org/simplefin/accounts");
      expect(url.username).to.equal("");
      expect(url.password).to.equal("");
      expect(url.searchParams.get("version")).to.equal("2");
      expect(calls[0].init.headers.Authorization).to.equal(
        `Basic ${Buffer.from("user123:pass456").toString("base64")}`,
      );
    });

    it("splits a 90-day range into requests of at most 45 days that cover it exactly", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, accountSet()));
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      const start = new Date(end.getTime() - 90 * DAY * 1000);
      await client.fetchAccounts(start, end);

      const ranges = calls.map((c) => {
        const p = new URL(c.url).searchParams;
        return [Number(p.get("start-date")), Number(p.get("end-date"))];
      });
      expect(ranges).to.have.length(2);
      expect(ranges[0][0]).to.equal(start.getTime() / 1000);
      expect(ranges[0][1]).to.equal(ranges[1][0]);
      expect(ranges[1][1]).to.equal(end.getTime() / 1000);
      for (const [from, to] of ranges) expect(to - from).to.be.at.most(45 * DAY);
    });

    it("merges each account's transactions across chunks, and the errlists", async () => {
      let n = 0;
      const { fetch } = fakeFetch(() => {
        n++;
        return response(
          200,
          accountSet({
            errlist: [{ code: "gen.x", msg: `chunk ${n}` }],
            accounts: [{ id: "ACT-1", name: "Checking", currency: "USD", transactions: [{ id: `T${n}`, posted: 1, amount: "1.00", description: "x" }] }],
          }),
        );
      });
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      const set = await client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end);

      expect(set.accounts).to.have.length(1);
      expect(set.accounts[0].transactions.map((t) => t.id)).to.deep.equal(["T1", "T2"]);
      expect(set.errlist.map((e) => e.msg)).to.deep.equal(["chunk 1", "chunk 2"]);
    });

    it("keeps one copy of a transaction that two chunks both return", async () => {
      const { fetch } = fakeFetch(() =>
        response(200, accountSet({
          accounts: [{ id: "ACT-1", currency: "USD", transactions: [{ id: "EDGE", posted: 1, amount: "1.00", description: "x" }] }],
        })),
      );
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      const set = await client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end);

      expect(set.accounts[0].transactions.map((t) => t.id)).to.deep.equal(["EDGE"]);
    });

    it("keeps one copy of an error that every chunk reports", async () => {
      const entry = { code: "act.auth", msg: "Needs attention.", account_id: "ACT-1" };
      const { fetch } = fakeFetch(() => response(200, accountSet({ errlist: [entry] })));
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      const set = await client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end);

      expect(set.errlist).to.deep.equal([entry]);
    });

    describe("warnings in the errors array (#2440)", () => {
      const ninetyDays = (client) => {
        const end = new Date("2026-10-19T00:00:00Z");
        return client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end);
      };

      it("keeps each string, once, across every chunk", async () => {
        let n = 0;
        const { fetch } = fakeFetch(() => {
          n++;
          return response(200, accountSet({ errors: ["You are making too many requests.", `chunk ${n}`] }));
        });
        const set = await ninetyDays(new SimpleFinClient(ACCESS_URL, fetch));

        expect(set.warnings).to.deep.equal(["You are making too many requests.", "chunk 1", "chunk 2"]);
      });

      it("ignores entries that aren't strings, and an errors field that isn't an array", async () => {
        const bodies = [accountSet({ errors: [42, null, { msg: "x" }, "Slow down."] }), accountSet({ errors: "nope" })];
        const { fetch } = fakeFetch(() => response(200, bodies.shift()));
        const set = await ninetyDays(new SimpleFinClient(ACCESS_URL, fetch));

        expect(set.warnings).to.deep.equal(["Slow down."]);
      });

      it("is empty when SimpleFIN sends none", async () => {
        const { fetch } = fakeFetch(() => response(200, accountSet()));
        const set = await ninetyDays(new SimpleFinClient(ACCESS_URL, fetch));

        expect(set.warnings).to.deep.equal([]);
      });
    });

    describe("reports every request it sends (#2441)", () => {
      const reporting = (fetch) => {
        const outcomes = [];
        const client = new SimpleFinClient(ACCESS_URL, fetch, (outcome) => {
          outcomes.push(outcome);
        });
        return { client, outcomes };
      };
      const sixtyDays = (client) => {
        const end = new Date("2026-10-19T00:00:00Z");
        return client.fetchAccounts(new Date(end.getTime() - 60 * DAY * 1000), end);
      };

      it("reports each chunk's status and whether it carried a warning", async () => {
        const bodies = [accountSet({ errors: ["Slow down."] }), accountSet()];
        const { client, outcomes } = reporting(fakeFetch(() => response(200, bodies.shift())).fetch);

        await sixtyDays(client);

        expect(outcomes).to.deep.equal([
          { status: 200, warned: true },
          { status: 200, warned: false },
        ]);
      });

      it("reports a refused request with its status before throwing", async () => {
        const { client, outcomes } = reporting(fakeFetch(() => response(403, "")).fetch);

        expect(await caught(client.fetchAccounts(new Date(), new Date(), { balancesOnly: true }))).to.be.instanceOf(SimpleFinForbiddenError);
        expect(outcomes).to.deep.equal([{ status: 403, warned: false }]);
      });

      it("reports a request that got no answer with no status", async () => {
        const { client, outcomes } = reporting(async () => {
          throw new Error("ECONNRESET");
        });

        expect(await caught(client.fetchAccounts(new Date(), new Date(), { balancesOnly: true }))).to.be.instanceOf(SimpleFinNetworkError);
        expect(outcomes).to.deep.equal([{ status: null, warned: false }]);
      });
    });

    it("asks for balances only in one request, without transactions", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, accountSet()));
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");
      await client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end, { balancesOnly: true });

      expect(calls).to.have.length(1);
      expect(new URL(calls[0].url).searchParams.get("balances-only")).to.equal("1");
    });

    it("returns the connections that name each account's institution, once across chunks", async () => {
      const connections = [{ conn_id: "CON-1", name: "First Bank", org_id: "ORG-1" }];
      const { fetch } = fakeFetch(() => response(200, { errlist: [], connections, accounts: [] }));
      const client = new SimpleFinClient(ACCESS_URL, fetch);
      const end = new Date("2026-10-19T00:00:00Z");

      const balances = await client.fetchAccounts(end, end, { balancesOnly: true });
      const chunked = await client.fetchAccounts(new Date(end.getTime() - 90 * DAY * 1000), end);

      expect(balances.connections).to.deep.equal(connections);
      expect(chunked.connections).to.deep.equal(connections);
    });

    const end = new Date("2026-10-19T00:00:00Z");
    const start = new Date(end.getTime() - 5 * DAY * 1000);
    const cases = [
      [403, SimpleFinForbiddenError, "SimpleFIN access was revoked. Disconnect and connect a new token."],
      [402, SimpleFinPaymentRequiredError, "Your SimpleFIN subscription needs renewing."],
      [500, SimpleFinResponseError, "SimpleFIN returned an error (HTTP 500). Try again later."],
    ];
    for (const [status, Type, message] of cases) {
      it(`maps HTTP ${status} to ${Type.name}`, async () => {
        const client = new SimpleFinClient(ACCESS_URL, fakeFetch(() => response(status, "nope")).fetch);
        const err = await caught(client.fetchAccounts(start, end));
        expect(err).to.be.instanceOf(Type);
        expect(err.message).to.equal(message);
      });
    }

    describe("gives up on a request SimpleFIN doesn't answer (#2500)", () => {
      const realTimeout = AbortSignal.timeout;
      let asked;
      beforeEach(() => {
        asked = [];
        AbortSignal.timeout = (ms) => {
          asked.push(ms);
          return realTimeout.call(AbortSignal, 5);
        };
      });
      afterEach(() => {
        AbortSignal.timeout = realTimeout;
      });
      const untilAborted = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

      it("names a 60-second timeout", () => {
        expect(SIMPLEFIN_REQUEST_TIMEOUT_MS).to.equal(60_000);
      });

      it("fails a request with no answer as a network error, counted with no status", async () => {
        const outcomes = [];
        const client = new SimpleFinClient(ACCESS_URL, (url, init) => untilAborted(init.signal), (o) => {
          outcomes.push(o);
        });

        const err = await caught(client.fetchAccounts(start, end));

        expect(asked).to.deep.equal([SIMPLEFIN_REQUEST_TIMEOUT_MS]);
        expect(err).to.be.instanceOf(SimpleFinNetworkError);
        expect(outcomes).to.deep.equal([{ status: null, warned: false }]);
      });

      it("fails a body that stops arriving as a network error", async () => {
        const client = new SimpleFinClient(ACCESS_URL, async (url, init) => {
          const body = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"accounts":'));
              init.signal.addEventListener("abort", () => controller.error(init.signal.reason));
            },
          });
          return new Response(body, { status: 200 });
        });

        expect(await caught(client.fetchAccounts(start, end))).to.be.instanceOf(SimpleFinNetworkError);
      });

      it("gives the claim the same timeout", async () => {
        const err = await caught(SimpleFinClient.claim(SETUP_TOKEN, (url, init) => untilAborted(init.signal)));

        expect(asked).to.deep.equal([SIMPLEFIN_REQUEST_TIMEOUT_MS]);
        expect(err).to.be.instanceOf(SimpleFinNetworkError);
      });
    });

    it("maps a thrown fetch to a network error", async () => {
      const client = new SimpleFinClient(ACCESS_URL, async (url) => {
        throw new TypeError(`fetch failed for ${url}`);
      });
      const err = await caught(client.fetchAccounts(start, end));
      expect(err).to.be.instanceOf(SimpleFinNetworkError);
      expect(err.message).to.equal("Couldn't reach SimpleFIN. Try again later.");
    });
  });

  describe("refuses redirects (#583)", () => {
    // A redirect could reach a host off SimpleFIN's allowlist; fetch must fail instead of following it.
    it("claims with redirect: error", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, ACCESS_URL));
      await SimpleFinClient.claim(SETUP_TOKEN, fetch);
      expect(calls[0].init.redirect).to.equal("error");
    });

    it("fetches accounts with redirect: error", async () => {
      const { fetch, calls } = fakeFetch(() => response(200, { errlist: [], accounts: [] }));
      await new SimpleFinClient(ACCESS_URL, fetch).fetchAccounts(new Date(0), new Date(0), { balancesOnly: true });
      expect(calls[0].init.redirect).to.equal("error");
    });
  });

  describe("never exposes the Access URL", () => {
    it("keeps it out of every error's message, stack and inspection", async () => {
      const failures = [
        () => response(403, ACCESS_URL),
        () => response(402, ACCESS_URL),
        () => response(500, ACCESS_URL),
        () => response(200, `not json ${ACCESS_URL}`),
        () => {
          throw new TypeError(`connect ECONNREFUSED ${ACCESS_URL}`);
        },
      ];
      for (const respond of failures) {
        const client = new SimpleFinClient(ACCESS_URL, async () => respond());
        const err = await caught(client.fetchAccounts(new Date(0), new Date(DAY * 1000)));
        expectNoAccessUrl(err.message);
        expectNoAccessUrl(err.stack);
        expectNoAccessUrl(util.inspect(err, { depth: 5 }));
      }
    });

    it("keeps it out of the client's own inspection and JSON", () => {
      const client = new SimpleFinClient(ACCESS_URL, async () => response(200, {}));
      expectNoAccessUrl(util.inspect(client, { depth: 5, showHidden: true }));
      expectNoAccessUrl(JSON.stringify(client));
      expect(util.inspect(client)).not.to.contain(Buffer.from("user123:pass456").toString("base64"));
    });

    it("rejects an Access URL without credentials, or off SimpleFIN's hosts, without echoing it", () => {
      for (const url of ["https://bridge.simplefin.org/simplefin", "https://u:p@internal.example/x"]) {
        let err;
        try {
          new SimpleFinClient(url, fetch);
        } catch (e) {
          err = e;
        }
        expect(err).to.be.instanceOf(SimpleFinResponseError);
        expect(err.message).not.to.contain("example");
      }
    });

    it("rejects a claim that answers with an Access URL off SimpleFIN's hosts", async () => {
      const { fetch } = fakeFetch(() => response(200, "https://u:p@internal.example/x"));
      const err = await caught(SimpleFinClient.claim(SETUP_TOKEN, fetch));
      expect(err).to.be.instanceOf(SimpleFinResponseError);
    });
  });
});
