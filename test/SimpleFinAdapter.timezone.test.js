const { expect } = require("chai");
const { SimpleFinAdapter } = require("../dist/adapters/SimpleFinAdapter");
const { pinTimezone } = require("./helpers/pinTimezone");

const at = (iso) => Date.parse(iso) / 1000;

function fakeClient(accountSet) {
  const calls = [];
  return {
    calls,
    fetchAccounts: async (start, end) => {
      calls.push({ start, end });
      return { errlist: [], accounts: [], ...accountSet };
    },
  };
}

async function pull(accounts, range = { fromDate: "2026-10-01", toDate: "2026-10-31" }) {
  const client = fakeClient({ accounts });
  const result = await new SimpleFinAdapter(client).pullTransactions({
    accounts: [{ accountId: 1, externalAccountId: "ACT-CHK" }],
    ...range,
  });
  return { client, account: result.accounts[0] };
}

const chk = (fields) => [{ id: "ACT-CHK", currency: "USD", transactions: [], ...fields }];

describe("SimpleFinAdapter dates in the local zone (#1890)", () => {
  pinTimezone("America/Los_Angeles");

  it("keeps a 20:00 charge on the last evening of the month on that day", async () => {
    const { account } = await pull(
      chk({ transactions: [{ id: "T1", amount: "-20.00", description: "DINNER", transacted_at: at("2026-11-01T03:00:00Z"), posted: at("2026-11-01T15:00:00Z") }] }),
    );
    expect(account.transactions[0]).to.include({ bookedAt: "2026-10-31", postedAt: "2026-11-01" });
  });

  it("converts a posted-only row the same way", async () => {
    const { account } = await pull(
      chk({ transactions: [{ id: "T2", amount: "-5.00", description: "COFFEE", posted: at("2026-11-01T06:30:00Z") }] }),
    );
    expect(account.transactions[0]).to.include({ bookedAt: "2026-10-31", postedAt: "2026-10-31" });
  });

  it("dates the balance and the newest pending row by the local day", async () => {
    const { account } = await pull(
      chk({
        balance: "10.00",
        "balance-date": at("2026-11-01T03:00:00Z"),
        transactions: [{ id: "P1", amount: "-1.00", description: "HOLD", pending: true, transacted_at: at("2026-11-01T03:00:00Z"), posted: 0 }],
      }),
    );
    expect(account.balance.asOf).to.equal("2026-10-31");
    expect(account.newestPendingAt).to.equal("2026-10-31");
  });

  it("asks for the range between local midnights, so an evening row isn't cut off the window's end", async () => {
    const { client } = await pull(chk({}), { fromDate: "2026-10-01", toDate: "2026-10-31" });
    expect(client.calls[0].start.toISOString()).to.equal("2026-10-01T07:00:00.000Z");
    expect(client.calls[0].end.toISOString()).to.equal("2026-11-01T07:00:00.000Z");
  });
});
