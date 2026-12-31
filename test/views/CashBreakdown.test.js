// Each Cash figure opens its rows in one dialog, by click, Enter or tap (#1287, #1264).

const { expect } = require("chai");
const { generateCashTiles } = require("../../dist/views/days/CashTiles");
const { renderCashBreakdown, renderCashBreakdownDialog } = require("../../dist/views/days/CashBreakdown");
const { CASH_STATUS_CELLS } = require("../../dist/models/CashStatusBreakdown");

const data = {
  currentMonth: "2026-03",
  today: "2026-03-12",
  accountBalances: {
    cash: { actual: 5000, forecast: 6000 },
    credit: { actual: -1200, forecast: -1000 },
    investment: { actual: 0, forecast: 0 },
  },
  priorMonthCashBalance: 4000,
  cashChurnData: { totalInflows: 3000, totalOutflows: -2000, inflowCount: 1, outflowCount: 1 },
  cashForecastData: { incomeTotal: 0, expenseTotal: -500, incomeItemCount: 0, expenseItemCount: 1 },
  accountTypes: ["cash", "credit"],
};

const openButtonOf = (html, cell) => html.match(new RegExp(`<button[^>]*data-testid="${cell}-open"[^>]*>`))?.[0];
const openedCells = (html) => [...html.matchAll(/data-testid="([a-z-]+)-open"/g)].map((match) => match[1]);

describe("Cash figures open their breakdown (#1287)", () => {
  const html = generateCashTiles(data);

  it("opens every cell the tiles show, and only cells the breakdown knows", () => {
    const shown = ["starting-cash", "actual-revenue", "actual-expense", "current-cash", "original-revenue", "original-expense", "remaining-revenue", "remaining-expense", "projected-eom", "planned-eom", "actual-net"];

    expect([...new Set(openedCells(html))].sort()).to.deep.equal([...shown].sort());
    for (const cell of openedCells(html)) expect(CASH_STATUS_CELLS, cell).to.include(cell);
  });

  it("makes each a real button loading that cell's rows for the month and account types", () => {
    for (const cell of openedCells(html)) {
      const button = openButtonOf(html, cell);

      expect(button).to.include('type="button"');
      expect(button).to.include('data-action="open-cash-breakdown"');
      expect(button).to.include('aria-haspopup="dialog"');
      expect(button).to.include('aria-controls="cash-breakdown-modal"');
      expect(button).to.include(`hx-get="/api/cash-status/breakdown?month=2026-03&amp;cell=${cell}&amp;accountTypes=cash&amp;accountTypes=credit"`);
      expect(button).to.include('hx-target="#cash-breakdown-body"');
      expect(button).to.match(/aria-label="[^"]+: show what makes it"/);
    }
  });

  it("has no inline handlers", () => {
    expect(html).to.not.match(/\son[a-z]+=/i);
  });

  it("has no button on a Starting Cash with no history to show", () => {
    const none = generateCashTiles({
      ...data,
      priorMonthCashBalance: null,
      accountBalances: { ...data.accountBalances, cash: { actual: 0, forecast: 0 } },
      cashChurnData: { totalInflows: 0, totalOutflows: 0, inflowCount: 0, outflowCount: 0 },
    });
    expect(openButtonOf(none, "starting-cash")).to.equal(undefined);
  });

  it("names each button with its tile and figure, so a screen reader hears the number", () => {
    expect(openButtonOf(html, "current-cash")).to.include('aria-label="Cash now $5,000.00: show what makes it"');
    expect(openButtonOf(html, "actual-expense")).to.include('aria-label="Money out so far -$2,000.00: show what makes it"');
  });

  it("renders the one dialog the figures open, labelled, with Close and no submit", () => {
    const dialog = renderCashBreakdownDialog();

    expect(html).to.include('id="cash-breakdown-modal"');
    expect(dialog).to.include('role="dialog"');
    expect(dialog).to.include('aria-modal="true"');
    expect(dialog).to.include('aria-labelledby="cash-breakdown-modal-title"');
    expect(dialog).to.include('id="cash-breakdown-modal-title"');
    expect(dialog).to.include('id="cash-breakdown-body"');
    expect(dialog).to.include('data-action="close-cash-breakdown"');
    expect(dialog).to.not.include("btn-primary");
  });
});

describe("renderCashBreakdown (#1287)", () => {
  const transaction = (description, amount, transferAccountName = null) => ({
    id: 1,
    date: "2026-03-04",
    description,
    amount,
    accountName: "Checking",
    transferAccountName,
  });

  it("lists each transaction with its date, account and amount, and the total the card shows", () => {
    const html = renderCashBreakdown({
      cell: "actual-expense",
      title: "Actual Expense",
      month: "2026-03",
      total: -1500,
      planned: false,
      groups: [
        {
          heading: "Money out",
          lines: [
            { kind: "transaction", transaction: transaction("Rent", -1200) },
            { kind: "transaction", transaction: transaction("Visa payment", -300, "Visa") },
          ],
          empty: "",
        },
      ],
      basis: "Cash accounts only.",
    });

    expect(html).to.include("Actual Expense</strong> · Mar 2026");
    expect(html).to.include("Rent");
    expect(html).to.include("Mar 4");
    expect(html).to.include("-$1,200.00");
    expect(html).to.match(/Transfer<\/span> <span class="cash-breakdown-detail">to Visa/);
    expect(html).to.match(/data-testid="cash-breakdown-total"[\s\S]*-\$1,500\.00/);
    expect(html).to.include("Cash accounts only.");
  });

  it("marks an inferred card payment in words and with ~, and plan amounts as planned", () => {
    const html = renderCashBreakdown({
      cell: "original-expense",
      title: "Forecast Expense",
      month: "2026-03",
      total: -1640,
      planned: true,
      groups: [
        {
          heading: "Planned out",
          lines: [
            { kind: "plan", plan: { kind: "item", label: "Flat", detail: "Rent", date: null, amount: -300, planned: -1500 } },
            {
              kind: "plan",
              plan: { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: "2026-03-27", amount: -1340, planned: null },
            },
          ],
          empty: "",
        },
      ],
      basis: "",
    });

    expect(html).to.include("$300.00 left of $1,500.00");
    expect(html).to.not.include("-$300.00 left of");
    expect(html).to.include('Card payment, Visa <span class="cash-breakdown-inferred">(inferred)</span>');
    expect(html).to.include("on Mar 27 · from Checking");
    expect(html).to.include('is-forecast">~-$1,340.00');
  });

  it("words an overdue inferred card payment as expected and not seen yet, and marks it (#1945)", () => {
    const html = renderCashBreakdown({
      cell: "original-expense",
      title: "Forecast Expense",
      month: "2026-03",
      total: -1340,
      planned: true,
      groups: [
        {
          heading: "Planned out",
          lines: [
            {
              kind: "plan",
              plan: { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: "2026-03-01", amount: -1340, planned: null, overdue: true },
            },
          ],
          empty: "",
        },
      ],
      basis: "",
    });

    expect(html).to.include("was expected Mar 1 · from Checking · not seen yet");
    expect(html).to.not.include("on Mar 1");
    expect(html).to.not.include("not matched yet");
    expect(html).to.match(/data-kind="card-payment" data-overdue="true"/);
  });

  it("words a card payment already made as paid, at its known amount: no (inferred), no ~ (#2260)", () => {
    const html = renderCashBreakdown({
      cell: "original-expense",
      title: "Original Expense",
      month: "2026-03",
      total: -1200,
      planned: true,
      groups: [
        {
          heading: "Planned out",
          lines: [
            {
              kind: "plan",
              plan: { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: "2026-03-05", amount: -1200, planned: null, paid: true },
            },
          ],
          empty: "",
        },
      ],
      basis: "",
    });

    expect(html).to.include("paid Mar 5 · from Checking");
    expect(html).to.not.include("(inferred)");
    expect(html).to.not.include("~");
    expect(html).to.match(/data-kind="card-payment" data-paid="true"/);
  });

  it("writes a revenue or net total as its card does, with + when positive", () => {
    const revenue = renderCashBreakdown({
      cell: "actual-revenue",
      title: "Actual Revenue",
      month: "2026-03",
      total: 1000,
      planned: false,
      groups: [],
      basis: "",
    });
    const current = renderCashBreakdown({ cell: "current-cash", title: "Current Cash", month: "2026-03", total: 1000, planned: false, groups: [], basis: "" });

    expect(revenue).to.match(/data-testid="cash-breakdown-total"[\s\S]*\+\$1,000\.00/);
    expect(current).to.not.include("+$1,000.00");
    const none = renderCashBreakdown({ cell: "actual-revenue", title: "Actual Revenue", month: "2026-03", total: 0, planned: false, groups: [], basis: "" });
    expect(none).to.match(/data-testid="cash-breakdown-total"[\s\S]*\+\$0\.00/);
  });

  describe("against the month plan (#1288)", () => {
    const gapLine = (kind, label, amount, extra = {}) => ({
      kind,
      label,
      amount,
      date: null,
      accountName: null,
      transferAccountName: null,
      planned: null,
      actual: null,
      budget: false,
      inferred: false,
      item: null,
      ...extra,
    });
    const gap = (parts = {}) => ({
      month: "2026-03",
      monthOpen: false,
      actualNet: 1254.5,
      planNet: 950,
      delta: 304.5,
      other: 0,
      groups: [
        {
          kind: "unplanned",
          lines: [gapLine("unplanned", "Corner shop", -45.5, { date: "2026-03-03", accountName: "Checking", actual: -45.5, item: "t3" })],
          more: { count: 3, amount: -20 },
          total: -65.5,
        },
        {
          kind: "off-amount",
          lines: [gapLine("off-amount", "Flat", 300, { date: "2026-03-02", accountName: "Checking", planned: -1500, actual: -1200, item: "t2" })],
          more: null,
          total: 300,
        },
        { kind: "missing", lines: [gapLine("missing", "Gym", 50, { planned: -50, item: "f12" })], more: null, total: 50 },
      ],
      ...parts,
    });
    const actualNet = (planGap) =>
      renderCashBreakdown({ cell: "actual-net", title: "Money in and out so far", month: "2026-03", total: 1254.5, planned: false, groups: [], basis: "", planGap });

    it("names each row that made the difference, its amount, account and date, linked to its row on Days", () => {
      const html = actualNet(gap({ other: 20, delta: 304.5 }));
      const section = html.slice(html.indexOf('data-testid="cash-plan-gap"'));

      expect(section).to.include("Against the month plan");
      expect(section).to.include("Not in the plan");
      expect(section).to.include("Different from the plan");
      expect(section).to.include("Planned, not seen");
      expect(section).to.include('href="/days?month=2026-03&amp;tab=categories#item-t3"');
      expect(section).to.include('href="/days?month=2026-03&amp;tab=categories#item-f12"');
      expect(section).to.match(/Mar 3[\s\S]*Corner shop[\s\S]*Checking[\s\S]*-\$45\.50/);
      expect(section).to.match(/Flat[\s\S]*planned -\$1,500\.00 · actual -\$1,200\.00[\s\S]*\+\$300\.00/);
      expect(section).to.match(/data-testid="cash-plan-gap-more"[\s\S]*and 3 more[\s\S]*-\$20\.00/);
      expect(section).to.match(/data-testid="cash-plan-gap-other"[\s\S]*\+\$20\.00/);
      expect(section).to.match(/data-testid="cash-plan-gap-total"[\s\S]*\+\$304\.50/);
      expect(section).to.include("+$1,254.50");
      expect(section).to.include("+$950.00");
    });

    it("closes the dialog when a row's link is followed, and has no inline handlers", () => {
      const html = actualNet(gap());
      expect(html).to.match(/<a [^>]*href="\/days\?month=2026-03&amp;tab=categories#item-t3"[^>]*data-action="close-cash-breakdown"/);
      expect(html).to.not.match(/\son[a-z]+=/i);
    });

    it("lists a row with no Days row, and an inferred card payment, without a link", () => {
      const html = actualNet(
        gap({
          groups: [
            { kind: "unplanned", lines: [gapLine("unplanned", "Visa payment", -120, { transferAccountName: "Visa", accountName: "Checking", date: "2026-03-27" })], more: null, total: -120 },
            { kind: "missing", lines: [gapLine("missing", "Card payment, Visa", 300, { planned: -300, inferred: true, date: "2026-03-27" })], more: null, total: 300 },
          ],
        }),
      );
      expect(html).to.not.include("#item-");
      expect(html).to.match(/Visa payment[\s\S]*to Visa/);
      expect(html).to.include("(inferred)");
    });

    it("says how much no single row explains instead of hiding it, and that an open month may still change", () => {
      const html = actualNet(gap({ other: -12.5, monthOpen: true }));
      expect(html).to.match(/data-testid="cash-plan-gap-other"[\s\S]*-\$12\.50/);
      expect(html).to.include("Planned, not seen yet");
      expect(html).to.match(/data-testid="cash-plan-gap-basis"[^>]*>[^<]*still open/);
    });

    it("says as predicted when actual net matched the plan", () => {
      const empty = (kind) => ({ kind, lines: [], more: null, total: 0 });
      const html = actualNet(gap({ delta: 0, actualNet: 950, groups: [empty("unplanned"), empty("off-amount"), empty("missing")] }));
      expect(html).to.match(/data-testid="cash-plan-gap-empty"[^>]*>As predicted/);
      expect(html).to.include("money in and out so far matches the month plan");
      expect(html).to.not.match(/actual net/i);
      expect(html).to.not.include("Not in the plan");
    });

    it("leaves the section out when the cell has no gap", () => {
      expect(actualNet(undefined)).to.not.include("cash-plan-gap");
    });
  });

  it("says so when a group has nothing in it", () => {
    const html = renderCashBreakdown({
      cell: "actual-revenue",
      title: "Actual Revenue",
      month: "2026-03",
      total: 0,
      planned: false,
      groups: [{ heading: "Money in", lines: [], empty: "No money came into cash this month." }],
      basis: "",
    });

    expect(html).to.include("No money came into cash this month.");
  });
});
