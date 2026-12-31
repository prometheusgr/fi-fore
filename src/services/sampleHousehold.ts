import { addMonths, getMonthEndDate, toDbTimestamp, toLocalDateString } from "../utils/dateUtils";

// Fixed so screenshots and tests see the same household every time.
export const SAMPLE_SEED = 1026;
// The current month plus three full ones: Months, the plan-vs-actual loop and the three card payments a pattern needs.
const HISTORY_MONTHS = 4;
// Past this many days without a pull the checking link reads stale (CASH_STALE_AFTER_DAYS is 3).
const STALE_PULL_DAYS = 6;
// One week left to check in, so Days opens on a check-in.
const UNRECONCILED_DAYS = 7;

export type SampleAccountType = "cash" | "credit" | "investment";

export interface SampleStatement {
  date: string;
  balance: number;
}

// A live bank link; the sample has no credentials, so only a fresh account carries one (a stale link would send Sync now to a dead end).
export interface SampleLiveLink {
  lastSyncedAt: string;
}

export interface SampleLoanTerms {
  annualRate: number;
  paymentForecastKey: string;
}

export interface SampleAccount {
  name: string;
  type: SampleAccountType;
  statements: SampleStatement[];
  lastImportedAt: string;
  link?: SampleLiveLink;
  loan?: SampleLoanTerms;
}

// What the bank reports for a linked account: its balance, and the pending rows that balance already counts.
export interface SampleBankBalance {
  account: string;
  balanceDate: string;
  balance: number;
  pendingTotal: number;
  pendingCount: number;
}

export interface SampleForecast {
  key: string;
  category: string;
  amount: number;
  frequency: "monthly" | "yearly";
  targetMonth: string;
  endMonth?: string;
  forecastType: "transaction" | "category";
  accountType: "cash" | "credit";
  notes: string;
}

export interface SampleWhatIfLine {
  title: string;
  category: string;
  amount: number;
  frequency: "monthly" | "once";
  targetMonth: string;
  endMonth: string | null;
}

export interface SampleWhatIf {
  name: string;
  startMonth: string;
  lines: SampleWhatIfLine[];
}

export interface SampleTransaction {
  date: string;
  account: string;
  description: string;
  amount: number;
  category: string;
  createdAt: string;
  reconciledAt: string | null;
  forecastKey: string | null;
  transferKey: string | null;
}

export interface SampleTransfer {
  key: string;
  from: string;
  to: string;
}

export interface SampleOwnedAsset {
  kind: "home" | "car" | "other";
  name: string;
  value: number;
  valueMonth: string;
  loanAccount: string | null;
  /** A home's fictional street address, for the lookup links (#2742) */
  address: string | null;
  vehicleYear: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
}

export interface SampleHousehold {
  accounts: SampleAccount[];
  forecasts: SampleForecast[];
  whatIfs: SampleWhatIf[];
  transactions: SampleTransaction[];
  transfers: SampleTransfer[];
  bankBalances: SampleBankBalance[];
  ownedAssets: SampleOwnedAsset[];
}

const CHECKING = "Everyday Checking";
const CARD = "Rewards Card";
const SAVINGS = "Rainy Day Savings";
const BROKERAGE = "Brokerage";
const HOME_LOAN = "Home Loan";
const CAR_LOAN = "Car Loan";

const CARD_OPENING_BALANCE = -386.2;

type Amount = number | [min: number, max: number];

interface Recurring {
  days: number[];
  account: string;
  description: string;
  category: string;
  amount: Amount;
  forecastKey?: string;
}

const RECURRING: Recurring[] = [
  { days: [1], account: CHECKING, description: "Payroll Deposit", category: "Paycheck", amount: 2850, forecastKey: "paycheck-1st" },
  { days: [15], account: CHECKING, description: "Payroll Deposit", category: "Paycheck", amount: 2850, forecastKey: "paycheck-15th" },
  { days: [2], account: CHECKING, description: "Transfer to Rainy Day Savings", category: "Savings", amount: -400, forecastKey: "savings" },
  { days: [2], account: CHECKING, description: "Brokerage Contribution", category: "Investments", amount: -500, forecastKey: "investments" },
  { days: [3], account: CHECKING, description: "Home Loan Payment", category: "Home Mortgage", amount: -1650, forecastKey: "mortgage" },
  { days: [12], account: CHECKING, description: "City Power & Water", category: "Utilities", amount: [-182, -138], forecastKey: "utilities" },
  { days: [5], account: CHECKING, description: "Car Loan Payment", category: "Automotive", amount: -420, forecastKey: "car-loan" },
  { days: [22], account: CHECKING, description: "Auto Insurance", category: "Insurance", amount: -118, forecastKey: "auto-insurance" },
  { days: [18], account: CARD, description: "Mobile Phone Bill", category: "Telephone", amount: -65, forecastKey: "phone" },
  { days: [9], account: CARD, description: "Streaming Service", category: "Media", amount: -15.99, forecastKey: "streaming" },
  { days: [2, 9, 16, 23, 30], account: CARD, description: "Neighborhood Grocer", category: "Groceries", amount: [-170, -105] },
  { days: [6, 20], account: CARD, description: "Fuel Stop", category: "Gasoline/Fuel", amount: [-58, -38] },
  { days: [5, 19], account: CARD, description: "Corner Bistro", category: "Restaurants", amount: [-72, -38] },
  { days: [11, 26], account: CARD, description: "Taco Window", category: "Restaurants", amount: [-34, -18] },
  { days: [7], account: CARD, description: "Hair Studio", category: "Personal Care", amount: [-48, -32] },
  { days: [14], account: CARD, description: "Craft Supply Shop", category: "Hobbies", amount: [-90, -40] },
  { days: [24], account: CARD, description: "Shoe Outlet", category: "Clothing/Shoes", amount: [-120, -60] },
  { days: [28], account: SAVINGS, description: "Interest Paid", category: "Interest", amount: [3.85, 4.4] },
  { days: [28], account: BROKERAGE, description: "Dividend", category: "Dividends", amount: [18, 26] },
];

// What the bank counts that fi-fore has not imported yet, and the unexplained difference it leaves.
const PENDING_CHARGE = -41.2;
const BANK_GAP = 28.5;
const GYM_FEE = -39;

// Paid from checking each month for the card's charges so far, as one transfer.
const CARD_PAYMENT_DAY = 25;

function monthlyForecast(
  key: string,
  category: string,
  amount: number,
  startMonth: string,
  accountType: "cash" | "credit",
  notes: string,
  forecastType: "transaction" | "category" = "transaction",
): SampleForecast {
  return { key, category, amount, frequency: "monthly", targetMonth: startMonth, forecastType, accountType, notes };
}

// Remaining months on the car loan (bought 2022, 5-year term, ~3 years left).
const CAR_LOAN_REMAINING_MONTHS = 36;
// The what-if's hypothetical car uses a fresh five-year term.
const WHATIF_CAR_LOAN_MONTHS = 60;

function whatIfsFor(currentMonth: string): SampleWhatIf[] {
  const start = addMonths(currentMonth, 3);
  return [
    {
      name: "A car",
      startMonth: start,
      lines: [
        { title: "Down payment", category: "Automotive", amount: -4000, frequency: "once", targetMonth: start, endMonth: null },
        { title: "Car loan", category: "Automotive", amount: -420, frequency: "monthly", targetMonth: start, endMonth: addMonths(start, WHATIF_CAR_LOAN_MONTHS - 1) },
        { title: "Second car insurance", category: "Insurance", amount: -55, frequency: "monthly", targetMonth: start, endMonth: null },
      ],
    },
  ];
}

function forecastsFor(startMonth: string, currentMonth: string): SampleForecast[] {
  return [
    monthlyForecast("paycheck-1st", "Paycheck", 2850, startMonth, "cash", "Paycheck, 1st"),
    monthlyForecast("paycheck-15th", "Paycheck", 2850, startMonth, "cash", "Paycheck, 15th"),
    monthlyForecast("savings", "Savings", -400, startMonth, "cash", "To Rainy Day Savings"),
    monthlyForecast("investments", "Investments", -500, startMonth, "cash", "To Brokerage"),
    monthlyForecast("mortgage", "Home Mortgage", -1650, startMonth, "cash", "Home loan"),
    { key: "car-loan", category: "Automotive", amount: -420, frequency: "monthly", targetMonth: startMonth, endMonth: addMonths(currentMonth, CAR_LOAN_REMAINING_MONTHS - 1), forecastType: "transaction", accountType: "cash", notes: "Car loan" },
    monthlyForecast("utilities", "Utilities", -160, startMonth, "cash", "Power and water"),
    monthlyForecast("auto-insurance", "Insurance", -118, startMonth, "cash", "Auto insurance"),
    monthlyForecast("gym", "Dues & Subscriptions", GYM_FEE, startMonth, "cash", "Gym membership"),
    monthlyForecast("phone", "Telephone", -65, startMonth, "credit", "Mobile phone"),
    monthlyForecast("streaming", "Media", -15.99, startMonth, "credit", "Streaming"),
    monthlyForecast("groceries", "Groceries", -620, startMonth, "credit", "Groceries", "category"),
    monthlyForecast("fuel", "Gasoline/Fuel", -140, startMonth, "credit", "Fuel", "category"),
    monthlyForecast("restaurants", "Restaurants", -260, startMonth, "credit", "Eating out", "category"),
    {
      key: "property-tax",
      category: "Taxes",
      amount: -2400,
      frequency: "yearly",
      targetMonth: addMonths(currentMonth, 2),
      forecastType: "transaction",
      accountType: "cash",
      notes: "Property tax",
    },
    {
      key: "home-insurance",
      category: "Home Insurance",
      amount: -1180,
      frequency: "yearly",
      targetMonth: addMonths(currentMonth, 4),
      forecastType: "transaction",
      accountType: "cash",
      notes: "Home insurance",
    },
  ];
}

// mulberry32: a small seeded generator, so the same seed gives the same household.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cents = (value: number) => Math.round(value * 100) / 100;

function dayOf(month: string, day: number): string | null {
  const date = `${month}-${String(day).padStart(2, "0")}`;
  return date <= getMonthEndDate(month) ? date : null;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes());
}

interface Clock {
  today: string;
  gymDay: number;
  stalePullAt: string;
  lastReconciledDay: string;
  reconciledImportAt: string;
  reconciledAt: string;
  newImportAt: string;
}

function clockFor(now: Date): Clock {
  const cutoff = addDays(now, -UNRECONCILED_DAYS);
  const cutoffNoon = new Date(cutoff.getFullYear(), cutoff.getMonth(), cutoff.getDate(), 12);
  return {
    today: toLocalDateString(now),
    // Two days before today's date in past months, so this month's fee is past its day and not yet charged (never before the 1st).
    gymDay: Math.max(1, Math.min(now.getDate() - 2, 28)),
    stalePullAt: toDbTimestamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() - STALE_PULL_DAYS, 12)),
    lastReconciledDay: toLocalDateString(cutoff),
    reconciledImportAt: toDbTimestamp(cutoffNoon),
    reconciledAt: toDbTimestamp(new Date(cutoffNoon.getTime() + 30 * 60 * 1000)),
    newImportAt: toDbTimestamp(new Date(now.getTime() - 60 * 60 * 1000)),
  };
}

function stamp(
  clock: Clock,
  row: Omit<SampleTransaction, "createdAt" | "reconciledAt">,
): SampleTransaction {
  const reconciled = row.date <= clock.lastReconciledDay;
  return {
    ...row,
    forecastKey: reconciled ? row.forecastKey : null,
    createdAt: reconciled ? clock.reconciledImportAt : clock.newImportAt,
    reconciledAt: reconciled ? clock.reconciledAt : null,
  };
}

function draw(amount: Amount, random: () => number): number {
  if (typeof amount === "number") return amount;
  const [min, max] = amount;
  return cents(min + (max - min) * random());
}

function recurringRows(month: string, clock: Clock, random: () => number): SampleTransaction[] {
  const rows: SampleTransaction[] = [];
  for (const item of RECURRING) {
    for (const day of item.days) {
      const date = dayOf(month, day);
      const amount = draw(item.amount, random);
      if (!date || date > clock.today) continue;
      rows.push(
        stamp(clock, {
          date,
          account: item.account,
          description: item.description,
          amount,
          category: item.category,
          forecastKey: item.forecastKey ?? null,
          transferKey: null,
        }),
      );
    }
  }
  return rows;
}

function gymRow(month: string, clock: Clock): SampleTransaction | null {
  const date = dayOf(month, clock.gymDay);
  if (!date || month >= clock.today.slice(0, 7)) return null;
  return stamp(clock, { date, account: CHECKING, description: "Gym Membership", category: "Dues & Subscriptions", amount: GYM_FEE, forecastKey: "gym", transferKey: null });
}

function cardChargesBefore(rows: SampleTransaction[], date: string): number {
  return -rows
    .filter((t) => t.account === CARD && t.amount < 0 && t.date < date)
    .reduce((sum, t) => sum + t.amount, 0);
}

function cardPayment(
  month: string,
  isFirstMonth: boolean,
  monthRows: SampleTransaction[],
  clock: Clock,
): { transfer: SampleTransfer; rows: SampleTransaction[] } | null {
  const date = dayOf(month, CARD_PAYMENT_DAY);
  // This month's payment is still to come (or late): the pattern projects it on its day.
  if (!date || month >= clock.today.slice(0, 7)) return null;
  const amount = cents(cardChargesBefore(monthRows, date) - (isFirstMonth ? CARD_OPENING_BALANCE : 0));
  const key = `card-payment-${month}`;
  const leg = { date, description: "Card Payment", category: "Uncategorized", forecastKey: null, transferKey: key };
  return {
    transfer: { key, from: CHECKING, to: CARD },
    rows: [
      stamp(clock, { ...leg, account: CHECKING, amount: -amount }),
      stamp(clock, { ...leg, account: CARD, amount }),
    ],
  };
}

// Month-end statements where the bank reports a balance: each is the last one plus the account's rows since, so none is off.
function monthEndStatements(opening: string, balance: number, months: string[], rows: SampleTransaction[]): SampleStatement[] {
  const statements = [{ date: opening, balance }];
  for (const month of months) {
    const previous = statements[statements.length - 1];
    const date = getMonthEndDate(month);
    const between = rows.filter((t) => t.date > previous.date && t.date <= date).reduce((sum, t) => sum + t.amount, 0);
    statements.push({ date, balance: cents(previous.balance + between) });
  }
  return statements;
}

function accountsFor(startMonth: string, clock: Clock, lastPullAt: string, transactions: SampleTransaction[]): SampleAccount[] {
  const rowsOf = (name: string) => transactions.filter((t) => t.account === name);
  const opening = getMonthEndDate(addMonths(startMonth, -1));
  const closedMonths = Array.from({ length: HISTORY_MONTHS - 1 }, (_, i) => addMonths(startMonth, i));
  return [
    { name: CHECKING, type: "cash", statements: [{ date: opening, balance: 3800 }], lastImportedAt: lastPullAt, link: { lastSyncedAt: lastPullAt } },
    { name: CARD, type: "credit", statements: [{ date: opening, balance: CARD_OPENING_BALANCE }], lastImportedAt: lastPullAt },
    {
      name: SAVINGS,
      type: "cash",
      statements: monthEndStatements(opening, 8400, closedMonths, rowsOf(SAVINGS)),
      lastImportedAt: clock.stalePullAt,
    },
    { name: HOME_LOAN, type: "credit", statements: [{ date: opening, balance: -248000 }], lastImportedAt: lastPullAt, loan: { annualRate: 6.5, paymentForecastKey: "mortgage" } },
    { name: CAR_LOAN, type: "credit", statements: [{ date: opening, balance: -18200 }], lastImportedAt: lastPullAt, loan: { annualRate: 5.9, paymentForecastKey: "car-loan" } },
    { name: BROKERAGE, type: "investment", statements: monthEndStatements(opening, 23650, closedMonths, rowsOf(BROKERAGE)), lastImportedAt: lastPullAt },
  ];
}

// The bank's balance for checking: what fi-fore holds, the pending charge it already counts, and a difference nobody explained.
function checkingBankBalance(accounts: SampleAccount[], transactions: SampleTransaction[], today: string): SampleBankBalance {
  const opening = accounts.find((a) => a.name === CHECKING)!.statements[0].balance;
  const held = transactions.filter((t) => t.account === CHECKING).reduce((sum, t) => sum + t.amount, opening);
  return { account: CHECKING, balanceDate: today, balance: cents(held + PENDING_CHARGE + BANK_GAP), pendingTotal: PENDING_CHARGE, pendingCount: 1 };
}

/** The demo household, dated relative to `now` so it never looks stale */
export function buildSampleHousehold(now: Date, seed: number = SAMPLE_SEED): SampleHousehold {
  const random = seededRandom(seed);
  const clock = clockFor(now);
  const currentMonth = clock.today.slice(0, 7);
  const startMonth = addMonths(currentMonth, 1 - HISTORY_MONTHS);

  const transactions: SampleTransaction[] = [];
  const transfers: SampleTransfer[] = [];
  for (let offset = 0; offset < HISTORY_MONTHS; offset++) {
    const month = addMonths(startMonth, offset);
    const gym = gymRow(month, clock);
    const monthRows = [...recurringRows(month, clock, random), ...(gym ? [gym] : [])];
    const payment = cardPayment(month, offset === 0, monthRows, clock);
    transactions.push(...monthRows, ...(payment?.rows ?? []));
    if (payment) transfers.push(payment.transfer);
  }
  transactions.sort((a, b) => a.date.localeCompare(b.date));

  const accounts = accountsFor(startMonth, clock, clock.newImportAt, transactions);
  const stale = accounts.find((a) => a.name === SAVINGS)!;
  const stamped = transactions.map((t) => (t.account === stale.name && t.createdAt > stale.lastImportedAt ? { ...t, createdAt: stale.lastImportedAt } : t));
  const ownedAssets: SampleOwnedAsset[] = [
    // The address is made up on purpose: no real household's (#2742)
    { kind: "home", name: "Our house", value: 419500, valueMonth: currentMonth, loanAccount: HOME_LOAN, address: "123 Sample Street, Springfield", vehicleYear: null, vehicleMake: null, vehicleModel: null },
    { kind: "car", name: "2022 Civic", value: 16800, valueMonth: currentMonth, loanAccount: CAR_LOAN, address: null, vehicleYear: "2022", vehicleMake: "Honda", vehicleModel: "Civic" },
  ];

  return {
    accounts,
    forecasts: forecastsFor(startMonth, currentMonth),
    whatIfs: whatIfsFor(currentMonth),
    transactions: stamped,
    transfers,
    bankBalances: [checkingBankBalance(accounts, stamped, clock.today)],
    ownedAssets,
  };
}
