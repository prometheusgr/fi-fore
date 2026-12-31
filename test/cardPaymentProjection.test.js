// Each card payment lands in the cash projection on its inferred day (#1865).

const { expect } = require("chai");
const {
  paymentDateIn,
  paymentDatesIn,
  projectCardPayments,
  coversCardPayment,
} = require("../dist/services/cardPaymentProjection");

const VISA = {
  status: "monthly-day",
  cardAccountId: 9,
  cardName: "Visa",
  paymentDay: 25,
  earliestDay: 24,
  latestDay: 26,
  sourceAccountId: 1,
  sourceAccountName: "Checking",
  paymentCount: 6,
  lastPaymentDate: "2026-10-25",
};

const basis = (overrides = {}) => ({
  pattern: VISA,
  owedSinceLastPayment: 400,
  chargesThisMonth: 250,
  planShare: 1,
  ...overrides,
});

const plan = (byMonth) => (month) => byMonth[month] ?? 0;
const never = () => false;

describe("paymentDateIn (#1865)", () => {
  it("keeps a day the month has", () => {
    expect(paymentDateIn("2026-11", 25)).to.equal("2026-11-25");
  });

  it("clamps the 31st to a 30-day month's last day", () => {
    expect(paymentDateIn("2026-11", 31)).to.equal("2026-11-30");
  });

  it("clamps to February's last day, leap year or not", () => {
    expect(paymentDateIn("2027-02", 30)).to.equal("2027-02-28");
    expect(paymentDateIn("2028-02", 31)).to.equal("2028-02-29");
  });
});

describe("paymentDatesIn (#1865)", () => {
  it("expects an every-14-days card on each date its interval reaches in the month (#1877)", () => {
    const biweekly = { ...VISA, status: "interval", intervalDays: 14, lastPaymentDate: "2026-10-23" };

    expect(paymentDatesIn(biweekly, "2026-11")).to.deep.equal(["2026-11-06", "2026-11-20"]);
    expect(paymentDatesIn(biweekly, "2027-01")).to.deep.equal(["2027-01-01", "2027-01-15", "2027-01-29"]);
  });

  it("expects a monthly-day card once a month, on its clamped day", () => {
    expect(paymentDatesIn({ ...VISA, paymentDay: 31 }, "2026-11")).to.deep.equal(["2026-11-30"]);
  });

  it("does not expect a payment the last one already made: a weekend shift lands it a day or two early", () => {
    expect(paymentDatesIn({ ...VISA, lastPaymentDate: "2026-11-23" }, "2026-11")).to.deep.equal([]);
    expect(paymentDatesIn({ ...VISA, lastPaymentDate: "2026-10-27" }, "2026-11")).to.deep.equal(["2026-11-25"]);
  });

  it("still expects next month's payment after this month's was paid late", () => {
    const fifth = { ...VISA, paymentDay: 5, lastPaymentDate: "2026-11-20" };

    expect(paymentDatesIn(fifth, "2026-11")).to.deep.equal([]);
    expect(paymentDatesIn(fifth, "2026-12")).to.deep.equal(["2026-12-05"]);
  });

  it("reads a payment made early for next month as covering this month's date too", () => {
    const first = { ...VISA, paymentDay: 1, lastPaymentDate: "2026-11-24" };

    expect(paymentDatesIn(first, "2026-11")).to.deep.equal([]);
    expect(paymentDatesIn(first, "2026-12")).to.deep.equal([]);
    expect(paymentDatesIn(first, "2027-01")).to.deep.equal(["2027-01-01"]);
  });
});

describe("projectCardPayments (#1865)", () => {
  const months = ["2026-11", "2026-12", "2027-01"];

  it("takes the next payment on the inferred day: owed since the last payment plus this month's card plan still to come", () => {
    const payments = projectCardPayments({
      bases: [basis()],
      today: "2026-11-10",
      months,
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 600, "2027-01": 700 }),
      suppressed: never,
    });

    expect(payments).to.deep.equal([
      { cardAccountId: 9, cardName: "Visa", sourceAccountId: 1, sourceAccountName: "Checking", month: "2026-11", date: "2026-11-25", amount: 750 },
      { cardAccountId: 9, cardName: "Visa", sourceAccountId: 1, sourceAccountName: "Checking", month: "2026-12", date: "2026-12-25", amount: 600 },
      { cardAccountId: 9, cardName: "Visa", sourceAccountId: 1, sourceAccountName: "Checking", month: "2027-01", date: "2027-01-25", amount: 700 },
    ]);
  });

  it("a projection trimmed to later months equals those months of a projection starting now", () => {
    const planned = plan({ "2026-11": 600, "2026-12": 610, "2027-01": 620, "2027-02": 630, "2027-03": 640, "2027-04": 650 });
    const fromNow = projectCardPayments({
      bases: [basis()],
      today: "2026-11-10",
      months: ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"],
      creditPlanOutflow: planned,
      suppressed: never,
    });

    const trimmed = fromNow.filter((p) => p.month >= "2027-02");

    expect(trimmed.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2027-02-25", 630],
      ["2027-03-25", 640],
      ["2027-04-25", 650],
    ]);
  });

  it("takes the rest of this month's plan with next month's first payment when this month's already landed, and later payments each take their own month (#2054)", () => {
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, lastPaymentDate: "2026-11-24" }, owedSinceLastPayment: 50, chargesThisMonth: 300 })],
      today: "2026-11-26",
      months,
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 650, "2027-01": 700 }),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2026-12-25", 1000],
      ["2027-01-25", 700],
    ]);
  });

  it("drops the payment in a month the household planned its own card payment, and still moves on a cycle", () => {
    const payments = projectCardPayments({
      bases: [basis()],
      today: "2026-11-10",
      months,
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 600, "2027-01": 700 }),
      suppressed: (cardId, month) => cardId === 9 && month === "2026-12",
    });

    expect(payments.map((p) => [p.month, p.amount])).to.deep.equal([
      ["2026-11", 750],
      ["2027-01", 700],
    ]);
  });

  it("splits the credit plan by each card's share and never pays out more plan than the card was charged against", () => {
    const payments = projectCardPayments({
      bases: [basis({ planShare: 0.25, chargesThisMonth: 400 })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({ "2026-11": 1000, "2026-12": 1000 }),
      suppressed: never,
    });

    expect(payments.map((p) => p.amount)).to.deep.equal([400, 250]);
  });

  it("lands on the month's last day for a 31st habit, and leaves months before this one alone", () => {
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, paymentDay: 31, lastPaymentDate: "2026-10-31" } })],
      today: "2026-11-10",
      months: ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02"],
      creditPlanOutflow: () => 100,
      suppressed: never,
    });

    expect(payments.map((p) => p.date)).to.deep.equal(["2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28"]);
  });

  it("splits one month of plan across two payments a card makes in that month (an every-N-days habit, #1877)", () => {
    const biweekly = (pattern, month) => (month === "2026-11" ? ["2026-11-13"] : [`${month}-04`, `${month}-18`]);
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, lastPaymentDate: "2026-10-30" } })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 800 }),
      suppressed: never,
      datesIn: biweekly,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2026-11-13", 750],
      ["2026-12-04", 400],
      ["2026-12-18", 400],
    ]);
  });

  it("lands both of an every-14-days card's payments inside one month, this month's plan still to come split between them (#1877)", () => {
    const biweekly = { status: "interval", cardAccountId: 9, cardName: "Visa", intervalDays: 14, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 9, lastPaymentDate: "2026-10-30", nextPaymentDate: "2026-11-13" };
    const payments = projectCardPayments({
      bases: [basis({ pattern: biweekly })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 800 }),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2026-11-13", 575],
      ["2026-11-27", 175],
      ["2026-12-11", 400],
      ["2026-12-25", 400],
    ]);
  });

  it("pays each month's plan once when an interval card skips a month (#1877)", () => {
    const everySixtyOne = { status: "interval", cardAccountId: 9, cardName: "Visa", intervalDays: 61, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 5, lastPaymentDate: "2026-09-20", nextPaymentDate: "2026-11-20" };
    const payments = projectCardPayments({
      bases: [basis({ pattern: everySixtyOne, owedSinceLastPayment: 0, chargesThisMonth: 0 })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"],
      creditPlanOutflow: () => 100,
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2026-11-20", 100],
      ["2027-01-20", 200],
      ["2027-03-22", 200],
    ]);
  });

  it("covers its own month's plan too when an interval card's first payment lands after this month (#1877, #2054)", () => {
    const everyNinety = { status: "interval", cardAccountId: 9, cardName: "Visa", intervalDays: 90, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 4, lastPaymentDate: "2026-10-22", nextPaymentDate: "2027-01-20" };
    const payments = projectCardPayments({
      bases: [basis({ pattern: everyNinety, owedSinceLastPayment: 0, chargesThisMonth: 0 })],
      today: "2026-11-25",
      months: ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"],
      creditPlanOutflow: () => 100,
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2027-01-20", 300],
      ["2027-04-20", 300],
    ]);
  });

  it("takes a missed interval cycle this month as one late payment, not one per missed date (#1877)", () => {
    const biweekly = { status: "interval", cardAccountId: 9, cardName: "Visa", intervalDays: 14, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 9, lastPaymentDate: "2026-10-23", nextPaymentDate: "2026-11-06" };
    const payments = projectCardPayments({
      bases: [basis({ pattern: biweekly })],
      today: "2026-11-25",
      months: ["2026-11"],
      creditPlanOutflow: plan({ "2026-11": 600 }),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([["2026-11-20", 750]]);
  });

  it("marks a payment dated before today as overdue, one dated today or later as not (#1909)", () => {
    const run = (today) =>
      projectCardPayments({ bases: [basis()], today, months: ["2026-11"], creditPlanOutflow: plan({ "2026-11": 600 }), suppressed: never });

    expect(run("2026-11-26")[0]).to.include({ date: "2026-11-25", overdue: true });
    expect(run("2026-11-25")[0]).to.not.have.property("overdue");
    expect(run("2026-11-20")[0]).to.not.have.property("overdue");
  });

  describe("an overdue payment whose cash leg already imported without a card credit (#2086)", () => {
    const run = (cashOutflows, today = "2026-11-26") =>
      projectCardPayments({
        bases: [basis({ cashOutflows })],
        today,
        months: ["2026-11"],
        creditPlanOutflow: plan({ "2026-11": 600 }),
        suppressed: never,
      });

    it("is not taken from cash again when an unpaired outflow of about its amount left the source account since the inferred day", () => {
      expect(run([{ date: "2026-11-25", amount: 740 }])).to.deep.equal([]);
    });

    it("counts a debit a weekend shift made a day or two early", () => {
      expect(run([{ date: "2026-11-23", amount: 750 }])).to.deep.equal([]);
    });

    it("keeps the payment when the outflow is a small purchase, not about its amount", () => {
      expect(run([{ date: "2026-11-25", amount: 40 }])).to.have.lengthOf(1);
    });

    it("keeps the payment when the outflow came before the inferred day", () => {
      expect(run([{ date: "2026-11-10", amount: 750 }])).to.have.lengthOf(1);
    });

    it("keeps a payment that is not yet overdue", () => {
      expect(run([{ date: "2026-11-25", amount: 750 }], "2026-11-25")).to.have.lengthOf(1);
    });
  });

  it("pays the charges of the statement cycle each payment clears, not the calendar month's share, when the close day is known (#1866)", () => {
    const statement = {
      closeDay: 2,
      paidThrough: "2026-10-02",
      activity: [
        { date: "2026-10-02", amount: 70 },
        { date: "2026-10-05", amount: 530 },
        { date: "2026-10-15", amount: -50 },
        { date: "2026-10-20", amount: 300 },
        { date: "2026-11-01", amount: 200 },
        { date: "2026-11-05", amount: 100 },
      ],
    };
    const payments = projectCardPayments({
      bases: [basis({ statement, chargesThisMonth: 300 })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 620 }),
      suppressed: never,
    });

    // Nov 25 clears the closed cycle Oct 3 to Nov 2; Dec 25 the open one: Nov 3 to today, the rest of November's plan, 2 of December's 31 days.
    expect(payments).to.deep.equal([
      { cardAccountId: 9, cardName: "Visa", sourceAccountId: 1, sourceAccountName: "Checking", month: "2026-11", date: "2026-11-25", amount: 980, statementCycle: { closeDay: 2, start: "2026-10-03", end: "2026-11-02" } },
      { cardAccountId: 9, cardName: "Visa", sourceAccountId: 1, sourceAccountName: "Checking", month: "2026-12", date: "2026-12-25", amount: 440, statementCycle: { closeDay: 2, start: "2026-11-03", end: "2026-12-02" } },
    ]);
  });

  it("takes a closed cycle whose payment never landed with the next payment, so no charge goes unpaid (#1866)", () => {
    const statement = { closeDay: 2, paidThrough: "2026-10-02", activity: [{ date: "2026-10-10", amount: 500 }, { date: "2026-11-10", amount: 300 }] };
    const payments = projectCardPayments({
      bases: [basis({ statement, chargesThisMonth: 0 })],
      today: "2026-12-01",
      months: ["2026-12", "2027-01"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount, p.statementCycle])).to.deep.equal([
      ["2026-12-25", 800, { closeDay: 2, start: "2026-10-03", end: "2026-12-02" }],
    ]);
  });

  it("projects no payment for a statement already paid after it closed, and the next one from the day after (#1866)", () => {
    const statement = { closeDay: 2, paidThrough: "2026-11-02", activity: [{ date: "2026-10-10", amount: 500 }, { date: "2026-11-06", amount: 300 }] };
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, lastPaymentDate: "2026-11-05" }, statement, chargesThisMonth: 300 })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount, p.statementCycle])).to.deep.equal([
      ["2026-12-25", 300, { closeDay: 2, start: "2026-11-03", end: "2026-12-02" }],
    ]);
  });

  it("pays the cycle that closes on a short month's last day when the payment day clamps onto it too (#1866)", () => {
    const thirtieth = { ...VISA, paymentDay: 30, earliestDay: 30, latestDay: 30, lastPaymentDate: "2027-01-30" };
    const statement = { closeDay: 28, paidThrough: "2027-01-28", activity: [{ date: "2027-01-20", amount: 999 }, { date: "2027-02-05", amount: 100 }, { date: "2027-03-05", amount: 40 }] };
    const payments = projectCardPayments({
      bases: [basis({ pattern: thirtieth, statement, chargesThisMonth: 100 })],
      today: "2027-02-10",
      months: ["2027-02", "2027-03"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount, p.statementCycle])).to.deep.equal([
      ["2027-02-28", 100, { closeDay: 28, start: "2027-01-29", end: "2027-02-28" }],
    ]);
  });

  it("adds what the last payment left of its statement to the next payment (#1866)", () => {
    const statement = { closeDay: 2, paidThrough: "2026-10-02", carried: 400, activity: [{ date: "2026-10-10", amount: 500 }] };
    const payments = projectCardPayments({
      bases: [basis({ statement })],
      today: "2026-11-10",
      months: ["2026-11"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount, p.statementCycle])).to.deep.equal([
      ["2026-11-25", 900, { closeDay: 2, start: "2026-10-03", end: "2026-11-02", carried: 400 }],
    ]);
  });

  it("takes the next statement from the cut-off the last statement payment cleared, not an extra payment after it (#1866)", () => {
    const statement = { closeDay: 2, paidThrough: "2026-10-02", activity: [{ date: "2026-10-10", amount: 1000 }] };
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, lastPaymentDate: "2026-11-03" }, statement })],
      today: "2026-11-10",
      months: ["2026-11"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([["2026-11-25", 1000]]);
  });

  it("carries the leftover to the next statement when the last payment, made after the close, left part of it (#1866)", () => {
    const statement = { closeDay: 2, paidThrough: "2026-11-02", carried: 400, activity: [{ date: "2026-11-06", amount: 300 }] };
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, lastPaymentDate: "2026-11-05" }, statement })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([["2026-12-25", 700]]);
  });

  it("plans a cycle that has not started yet from the months it spans, day by day (#1866)", () => {
    const payments = projectCardPayments({
      bases: [basis({ statement: { closeDay: 2, paidThrough: "2026-10-02", activity: [] }, chargesThisMonth: 0 })],
      today: "2026-11-10",
      months: ["2026-11", "2026-12", "2027-01"],
      creditPlanOutflow: plan({ "2026-11": 600, "2026-12": 620, "2027-01": 310 }),
      suppressed: never,
    });

    // Jan 25 clears Dec 3 to Jan 2: 29 of December's 31 days and 2 of January's 31.
    expect(payments.map((p) => [p.date, p.amount])).to.deep.equal([
      ["2026-12-25", 640],
      ["2027-01-25", 600],
    ]);
  });

  it("skips a card with no source account: fi-fore cannot say which cash it leaves", () => {
    const payments = projectCardPayments({
      bases: [basis({ pattern: { ...VISA, sourceAccountId: null, sourceAccountName: null } })],
      today: "2026-11-10",
      months,
      creditPlanOutflow: plan({ "2026-11": 600 }),
      suppressed: never,
    });

    expect(payments).to.deep.equal([]);
  });

  it("projects nothing for a cycle with nothing owed", () => {
    const payments = projectCardPayments({
      bases: [basis({ owedSinceLastPayment: 0, chargesThisMonth: 0 })],
      today: "2026-11-10",
      months: ["2026-11"],
      creditPlanOutflow: plan({}),
      suppressed: never,
    });

    expect(payments).to.deep.equal([]);
  });
});

describe("coversCardPayment (#1865)", () => {
  const cards = ["Visa", "Amex"];
  const cardIds = { Visa: 1, Amex: 2, "Visa Gold": 3 };
  const card = (cardName) => ({ cardAccountId: cardIds[cardName] ?? 99, cardName });
  const item = (overrides) => ({ id: 1, category: "Bills", amount: -900, frequency: "monthly", account_type: "cash", ...overrides });

  it("covers no card once the household chose none, whatever its words (#2731)", () => {
    const chosenNone = item({ notes: "Credit Card Payment, Visa", card_account_id: null, card_chosen: 1 });

    expect(coversCardPayment(chosenNone, card("Visa"), cards)).to.equal(false);
  });

  it("reads Credit View's payment plan item as covering every card when it names none", () => {
    expect(coversCardPayment(item({ notes: "Credit Card Payment" }), card("Visa"), cards)).to.equal(true);
    expect(coversCardPayment(item({ notes: "Credit Card Payment" }), card("Amex"), cards)).to.equal(true);
  });

  it("reads one that names a card as covering that card only", () => {
    expect(coversCardPayment(item({ category: "Card Payment", notes: "Amex" }), card("Amex"), cards)).to.equal(true);
    expect(coversCardPayment(item({ category: "Card Payment", notes: "Amex" }), card("Visa"), cards)).to.equal(false);
  });

  it("reads the longest card name an item gives, so Visa Gold's payment leaves Visa's alone", () => {
    const gold = item({ notes: "Card payment Visa Gold" });

    expect(coversCardPayment(gold, card("Visa Gold"), ["Visa", "Visa Gold"])).to.equal(true);
    expect(coversCardPayment(gold, card("Visa"), ["Visa", "Visa Gold"])).to.equal(false);
  });

  it("does not read Credit View's own note as naming a card called Credit Card, nor a word that only contains a card's name", () => {
    const names = ["Credit Card", "Amex", "Chase"];

    expect(coversCardPayment(item({ notes: "Credit Card Payment" }), card("Amex"), names)).to.equal(true);
    expect(coversCardPayment(item({ category: "Card payment" }), card("Amex"), names)).to.equal(true);
  });

  // Owner decision, 23 December 2026 (#2753): words left over that name no existing card mean the item pays no card.
  it("covers no card when its words name one that no longer exists (#2753)", () => {
    const orphan = item({ category: "Card payment", notes: "Discover" });

    expect(coversCardPayment(orphan, card("Visa"), cards)).to.equal(false);
    expect(coversCardPayment(orphan, card("Amex"), cards)).to.equal(false);
  });

  it("covers no card when its words are leftover text naming no card (#2753)", () => {
    const names = ["Credit Card", "Amex", "Chase"];

    expect(coversCardPayment(item({ category: "Card payment", notes: "purchase" }), card("Amex"), names)).to.equal(false);
  });

  it("ignores other cash items, card-side items and money coming in", () => {
    expect(coversCardPayment(item({ category: "Groceries" }), card("Visa"), cards)).to.equal(false);
    expect(coversCardPayment(item({ notes: "Card payment", account_type: "credit" }), card("Visa"), cards)).to.equal(false);
    expect(coversCardPayment(item({ notes: "Card payment", amount: 50 }), card("Visa"), cards)).to.equal(false);
  });

  describe("an item saved for a card (#1908)", () => {
    it("covers that card however it is worded", () => {
      expect(coversCardPayment(item({ category: "Bills", notes: "Visa bill", card_account_id: 1 }), card("Visa"), cards)).to.equal(true);
      expect(coversCardPayment(item({ category: "Bills", notes: null, card_account_id: 1 }), card("Visa"), cards)).to.equal(true);
    });

    it("never covers another card, even when its words say card payment or name that card", () => {
      expect(coversCardPayment(item({ notes: "Credit Card Payment", card_account_id: 1 }), card("Amex"), cards)).to.equal(false);
      expect(coversCardPayment(item({ notes: "Amex card payment", card_account_id: 1 }), card("Amex"), cards)).to.equal(false);
    });

    it("still covers nothing when it is not cash going out", () => {
      expect(coversCardPayment(item({ card_account_id: 1, account_type: "credit" }), card("Visa"), cards)).to.equal(false);
      expect(coversCardPayment(item({ card_account_id: 1, amount: 50 }), card("Visa"), cards)).to.equal(false);
    });
  });
});
