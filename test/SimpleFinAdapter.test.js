const { expect } = require("chai");
const { SimpleFinAdapter } = require("../dist/adapters/SimpleFinAdapter");
const { pinTimezone } = require("./helpers/pinTimezone");

/** Stands in for SimpleFinClient; records the range it was asked for. */
function fakeClient(accountSet) {
  const calls = [];
  return {
    calls,
    fetchAccounts: async (start, end, options) => {
      calls.push({ start, end, options });
      return { errlist: [], accounts: [], ...accountSet };
    },
  };
}

const at = (iso) => Date.parse(iso) / 1000;

function txn(overrides = {}) {
  return {
    id: "TRN-1",
    posted: at("2026-09-02T12:00:00Z"),
    amount: "-12.34",
    description: "COFFEE SHOP",
    ...overrides,
  };
}

const linked = [
  { accountId: 1, externalAccountId: "ACT-CHK" },
  { accountId: 2, externalAccountId: "ACT-CC" },
];

async function pull(accountSet, accounts = linked) {
  const client = fakeClient(accountSet);
  const result = await new SimpleFinAdapter(client).pullTransactions({
    accounts,
    fromDate: "2026-07-21",
    toDate: "2026-10-19",
  });
  return { result, client };
}

const resultFor = (result, accountId) => result.accounts.find((a) => a.accountId === accountId);

describe("SimpleFinAdapter", () => {
  pinTimezone("UTC");
  it("asks SimpleFIN once for the whole range, end-exclusive the day after toDate", async () => {
    const { client } = await pull({});
    expect(client.calls).to.have.length(1);
    expect(client.calls[0].start.toISOString()).to.equal("2026-07-21T00:00:00.000Z");
    expect(client.calls[0].end.toISOString()).to.equal("2026-10-20T00:00:00.000Z");
  });

  it("returns a result per linked account, mapping its transactions", async () => {
    const { result } = await pull({
      accounts: [
        { id: "ACT-CHK", name: "Checking", currency: "USD", transactions: [txn()] },
        { id: "ACT-CC", name: "Card", currency: "USD", transactions: [txn({ id: "TRN-2", amount: "-5.00", description: "LUNCH" })] },
        { id: "ACT-UNLINKED", name: "Savings", currency: "USD", transactions: [txn({ id: "TRN-3" })] },
      ],
    });

    expect(result.sourceName).to.equal("simplefin");
    expect(result.accounts.map((a) => a.accountId)).to.deep.equal([1, 2]);
    expect(resultFor(result, 1).transactions).to.deep.equal([
      { externalId: "TRN-1", bookedAt: "2026-09-02", postedAt: "2026-09-02", description: "COFFEE SHOP", amount: -12.34, currency: "USD" },
    ]);
    expect(resultFor(result, 2).transactions.map((t) => t.externalId)).to.deep.equal(["TRN-2"]);
  });

  it("dates a transaction by transacted_at, falling back to posted, as a day in the pinned zone", async () => {
    const { result } = await pull({
      accounts: [
        {
          id: "ACT-CHK",
          currency: "USD",
          transactions: [
            txn({ id: "A", transacted_at: at("2026-08-31T23:30:00Z"), posted: at("2026-09-02T01:00:00Z") }),
            txn({ id: "B", posted: at("2026-09-03T23:59:59Z") }),
          ],
        },
      ],
    });
    expect(resultFor(result, 1).transactions.map((t) => t.bookedAt)).to.deep.equal(["2026-08-31", "2026-09-03"]);
  });

  it("keeps the posted day alongside, for the cutover to compare against (#584)", async () => {
    const { result } = await pull({
      accounts: [
        {
          id: "ACT-CHK",
          currency: "USD",
          transactions: [txn({ id: "A", transacted_at: at("2026-08-31T23:30:00Z"), posted: at("2026-09-02T01:00:00Z") })],
        },
      ],
    });
    expect(resultFor(result, 1).transactions[0]).to.include({ bookedAt: "2026-08-31", postedAt: "2026-09-02" });
  });

  it("skips pending and not-yet-posted transactions", async () => {
    const { result } = await pull({
      accounts: [
        {
          id: "ACT-CHK",
          currency: "USD",
          transactions: [txn({ id: "P", pending: true }), txn({ id: "Z", posted: 0 }), txn({ id: "OK" })],
        },
      ],
    });
    expect(resultFor(result, 1).transactions.map((t) => t.externalId)).to.deep.equal(["OK"]);
  });

  describe("pending charges (#742)", () => {
    const account = (transactions) => ({ accounts: [{ id: "ACT-CHK", currency: "USD", transactions }] });

    it("counts pending rows it drops, and reports the newest one's day", async () => {
      const { result } = await pull(
        account([
          txn({ id: "P1", pending: true, transacted_at: at("2026-10-01T09:00:00Z") }),
          txn({ id: "P2", pending: true, transacted_at: at("2026-10-03T09:00:00Z") }),
          txn({ id: "OK" }),
        ]),
      );
      expect(resultFor(result, 1)).to.include({ pendingCount: 2, newestPendingAt: "2026-10-03" });
      expect(resultFor(result, 1).transactions.map((t) => t.externalId)).to.deep.equal(["OK"]);
    });

    it("counts a row with no posted time as pending, with no age when it has no date either", async () => {
      const { result } = await pull(account([txn({ id: "Z", posted: 0 })]));
      expect(resultFor(result, 1).pendingCount).to.equal(1);
      expect(resultFor(result, 1).newestPendingAt).to.equal(undefined);
    });

    it("totals the pending amounts it drops, signed as the bank sent them", async () => {
      const { result } = await pull(
        account([txn({ id: "P1", pending: true, amount: "-12.50" }), txn({ id: "P2", pending: true, amount: "-7.25" }), txn({ id: "OK" })]),
      );
      expect(resultFor(result, 1).pendingTotal).to.equal(-19.75);
    });

    it("reports zero when nothing is pending", async () => {
      const { result } = await pull(account([txn({ id: "OK" })]));
      expect(resultFor(result, 1).pendingCount).to.equal(0);
    });

    it("keeps the count on an account that also has an error", async () => {
      const { result } = await pull({
        errlist: [{ code: "con.auth", msg: "Sign in again" }],
        ...account([txn({ id: "P", pending: true })]),
      });
      expect(resultFor(result, 1)).to.include({ pendingCount: 1, needsReauth: true });
    });
  });

  it("parses the amount string, keeping its sign", async () => {
    const { result } = await pull({
      accounts: [{ id: "ACT-CHK", currency: "USD", transactions: [txn({ id: "D", amount: "1500.00" }), txn({ id: "W", amount: "-0.99" })] }],
    });
    expect(resultFor(result, 1).transactions.map((t) => t.amount)).to.deep.equal([1500, -0.99]);
  });

  it("makes a blank or non-numeric amount NaN, so validation rejects it instead of importing 0", async () => {
    const { result } = await pull({
      accounts: [{ id: "ACT-CHK", currency: "USD", transactions: [txn({ id: "E", amount: "" }), txn({ id: "S", amount: "  " }), txn({ id: "X", amount: "12abc" })] }],
    });
    for (const t of resultFor(result, 1).transactions) expect(t.amount).to.be.NaN;
  });

  it("gives an errlist entry to its account's connection only", async () => {
    const { result } = await pull({
      errlist: [{ code: "act.auth", msg: "Card login needs attention.", account_id: "ACT-CC" }],
      accounts: [
        { id: "ACT-CHK", currency: "USD", transactions: [txn()] },
        { id: "ACT-CC", currency: "USD", transactions: [] },
      ],
    });
    expect(resultFor(result, 1).error).to.equal(undefined);
    expect(resultFor(result, 2).error).to.equal("SimpleFIN: Card login needs attention.");
  });

  it("gives an errlist entry without a linked account to every connection", async () => {
    const { result } = await pull({
      errlist: [
        { code: "gen.maint", msg: "SimpleFIN is under maintenance." },
        { code: "act.x", msg: "Unlinked account failed.", account_id: "ACT-UNLINKED" },
      ],
      accounts: [
        { id: "ACT-CHK", currency: "USD", transactions: [] },
        { id: "ACT-CC", currency: "USD", transactions: [] },
      ],
    });
    for (const id of [1, 2]) {
      expect(resultFor(result, id).error).to.equal("SimpleFIN: SimpleFIN is under maintenance. Unlinked account failed.");
    }
  });

  describe("a connection-scoped error (#739)", () => {
    const AUTH = { code: "con.auth", msg: "Authentication required", conn_id: "CON-A" };
    const threeLinked = [...linked, { accountId: 3, externalAccountId: "ACT-SAV" }];
    const twoBanks = [
      { id: "ACT-CHK", conn_id: "CON-A", currency: "USD", transactions: [] },
      { id: "ACT-CC", conn_id: "CON-B", currency: "USD", transactions: [] },
      { id: "ACT-SAV", conn_id: "CON-A", currency: "USD", transactions: [] },
    ];

    it("marks only the accounts on that bank login", async () => {
      const { result } = await pull({ errlist: [AUTH], accounts: twoBanks.slice(0, 2) });
      expect(resultFor(result, 1).error).to.equal("SimpleFIN: Authentication required");
      expect(resultFor(result, 2).error).to.equal(undefined);
    });

    it("marks every linked account on the login, and no others", async () => {
      const { result } = await pull({ errlist: [AUTH], accounts: twoBanks }, threeLinked);
      expect(resultFor(result, 1).error).to.equal("SimpleFIN: Authentication required");
      expect(resultFor(result, 3).error).to.equal("SimpleFIN: Authentication required");
      expect(resultFor(result, 2).error).to.equal(undefined);
    });

    it("shares one whose connection no linked account is on", async () => {
      const { result } = await pull({ errlist: [{ ...AUTH, conn_id: "CON-Z" }], accounts: twoBanks.slice(0, 2) });
      for (const id of [1, 2]) expect(resultFor(result, id).error).to.equal("SimpleFIN: Authentication required");
    });

    it("joins an account's own error with its connection's", async () => {
      const { result } = await pull({
        errlist: [{ code: "act.failed", msg: "Try again later.", account_id: "ACT-CHK" }, AUTH],
        accounts: twoBanks.slice(0, 2),
      });
      expect(resultFor(result, 1).error).to.equal("SimpleFIN: Try again later. Authentication required");
      expect(resultFor(result, 2).error).to.equal(undefined);
    });

    it("routes unknown subcodes by their prefix", async () => {
      const { result } = await pull({
        errlist: [
          { code: "con.xyz", msg: "Bank A odd.", conn_id: "CON-A" },
          { code: "act.xyz", msg: "Card odd.", account_id: "ACT-CC" },
          { code: "gen.xyz", msg: "All odd." },
        ],
        accounts: twoBanks.slice(0, 2),
      });
      expect(resultFor(result, 1).error).to.equal("SimpleFIN: Bank A odd. All odd.");
      expect(resultFor(result, 2).error).to.equal("SimpleFIN: Card odd. All odd.");
    });

    it("finds the login of an account the response left out by its saved connection", async () => {
      const { result } = await pull(
        { errlist: [AUTH], accounts: [twoBanks[1]] },
        [{ accountId: 1, externalAccountId: "ACT-CHK", externalConnectionId: "CON-A" }, linked[1]],
      );
      expect(resultFor(result, 1).error).to.equal("SimpleFIN: Authentication required");
      expect(resultFor(result, 2).error).to.equal(undefined);
    });

    describe("needing a sign-in (#740)", () => {
      it("flags only the accounts on a con.auth login", async () => {
        const { result } = await pull({ errlist: [AUTH], accounts: twoBanks.slice(0, 2) });
        expect(resultFor(result, 1).needsReauth).to.equal(true);
        expect(resultFor(result, 2).needsReauth).to.equal(undefined);
      });

      it("flags every linked account for a gen.auth entry", async () => {
        const { result } = await pull({ errlist: [{ code: "gen.auth", msg: "Bridge rejected us." }], accounts: twoBanks.slice(0, 2) });
        for (const id of [1, 2]) expect(resultFor(result, id).needsReauth).to.equal(true);
      });

      it("does not flag con.auth-less errors, act.auth included", async () => {
        const { result } = await pull({
          errlist: [
            { code: "con.xyz", msg: "Bank A odd.", conn_id: "CON-A" },
            { code: "act.auth", msg: "Card odd.", account_id: "ACT-CC" },
          ],
          accounts: twoBanks.slice(0, 2),
        });
        for (const id of [1, 2]) expect(resultFor(result, id).needsReauth).to.equal(undefined);
      });

      it("keeps SimpleFIN's message as the error", async () => {
        const { result } = await pull({ errlist: [AUTH], accounts: twoBanks.slice(0, 2) });
        expect(resultFor(result, 1).error).to.equal("SimpleFIN: Authentication required");
      });
    });

    it("reports the connection each returned account is on, to be saved", async () => {
      const { result } = await pull({ accounts: twoBanks.slice(0, 2) });
      expect(resultFor(result, 1).externalConnectionId).to.equal("CON-A");
      expect(resultFor(result, 2).externalConnectionId).to.equal("CON-B");
    });
  });

  it("passes SimpleFIN's warnings on without failing any account (#2440)", async () => {
    const { result } = await pull({
      warnings: ["You are making too many requests."],
      accounts: [
        { id: "ACT-CHK", currency: "USD", transactions: [txn()] },
        { id: "ACT-CC", currency: "USD", transactions: [] },
      ],
    });
    expect(result.warnings).to.deep.equal(["You are making too many requests."]);
    expect(result.accounts.map((a) => a.error)).to.deep.equal([undefined, undefined]);
    expect(resultFor(result, 1).transactions).to.have.length(1);
  });

  it("reports a linked account SimpleFIN no longer returns", async () => {
    const { result } = await pull({ accounts: [{ id: "ACT-CHK", currency: "USD", transactions: [] }] });
    expect(resultFor(result, 2).error).to.equal(
      "SimpleFIN didn't return this account. Check it in SimpleFIN Bridge, or link it again.",
    );
    expect(resultFor(result, 2).transactions).to.deep.equal([]);
  });

  describe("the bank's balance (#748)", () => {
    const account = (fields) => ({ accounts: [{ id: "ACT-CHK", currency: "USD", transactions: [], ...fields }] });

    it("carries the balance and its day, per account rather than per row", async () => {
      const { result } = await pull(account({ balance: "1234.56", "balance-date": at("2026-10-18T23:30:00Z"), transactions: [txn()] }));
      expect(resultFor(result, 1).balance).to.deep.equal({ amount: 1234.56, asOf: "2026-10-18" });
      expect(resultFor(result, 1).transactions[0]).to.not.have.property("balance");
    });

    it("keeps a negative balance as the bank sent it", async () => {
      const { result } = await pull(account({ balance: "-50.25", "balance-date": at("2026-10-18T12:00:00Z") }));
      expect(resultFor(result, 1).balance.amount).to.equal(-50.25);
    });

    it("reports a balance with no date as undated, for the sync to date", async () => {
      const { result } = await pull(account({ balance: "10.00" }));
      expect(resultFor(result, 1).balance).to.deep.equal({ amount: 10 });
    });

    it("reports no balance when the bank sent none or something unreadable", async () => {
      const { result } = await pull({
        accounts: [
          { id: "ACT-CHK", currency: "USD", transactions: [] },
          { id: "ACT-CC", currency: "USD", balance: "n/a", "balance-date": at("2026-10-18T12:00:00Z"), transactions: [] },
        ],
      });
      expect(resultFor(result, 1).balance).to.equal(undefined);
      expect(resultFor(result, 2).balance).to.equal(undefined);
    });

    it("keeps an honest zero", async () => {
      const { result } = await pull(account({ balance: "0.00", "balance-date": at("2026-10-18T12:00:00Z") }));
      expect(resultFor(result, 1).balance).to.deep.equal({ amount: 0, asOf: "2026-10-18" });
    });
  });
});

describe("SimpleFinAdapter holdings (#2420)", () => {
  const holding = (overrides = {}) => ({
    id: "HOL-1",
    created: at("2026-12-01T12:00:00Z"),
    currency: "USD",
    cost_basis: "0.00",
    description: "Example Corp",
    market_value: "1234.50",
    purchase_price: "0.00",
    shares: "10.5",
    symbol: "EXM",
    ...overrides,
  });
  const brokerage = (extra) => ({ accounts: [{ id: "ACT-CHK", name: "Brokerage", currency: "USD", transactions: [], ...extra }] });

  it("passes on each position the bank reports, as numbers", async () => {
    const { result } = await pull(brokerage({ holdings: [holding()] }));

    expect(resultFor(result, 1).holdings).to.deep.equal([
      { symbol: "EXM", description: "Example Corp", shares: 10.5, marketValue: 1234.5, currency: "USD" },
    ]);
  });

  it("passes an empty list on, so a sold-out account clears its positions", async () => {
    const { result } = await pull(brokerage({ holdings: [] }));

    expect(resultFor(result, 1).holdings).to.deep.equal([]);
  });

  it("reads a missing list as no positions, so old ones don't linger", async () => {
    const { result } = await pull(brokerage({}));

    expect(resultFor(result, 1).holdings).to.deep.equal([]);
  });

  it("drops a position whose shares or value it can't read", async () => {
    const { result } = await pull(
      brokerage({ holdings: [holding({ symbol: "BAD", market_value: "" }), holding({ symbol: "ODD", shares: "n/a" }), holding()] }),
    );

    expect(resultFor(result, 1).holdings.map((h) => h.symbol)).to.deep.equal(["EXM"]);
  });
});
