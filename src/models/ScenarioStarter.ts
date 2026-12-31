export type ScenarioLineFrequency = "monthly" | "quarterly" | "yearly" | "once";

// "in" adds money to the plan, "out" takes it away; the line the household fills saves a typed amount that way (#2579).
export type ScenarioLineDirection = "in" | "out";

// The household's plan items a lever line stands for (#2579).
export type StarterPlanMatch = "home" | "car-payment" | "fuel" | "car-insurance" | "car-upkeep";

export interface ScenarioStarterLine {
  label: string;
  category: string;
  frequency: ScenarioLineFrequency;
  direction: ScenarioLineDirection;
  // Takes the category of the first plan item it matches.
  match?: StarterPlanMatch;
  // "stop": one line per matched item at its own amount, frequency and months, which sets it against the plan.
  fill?: "stop";
  // The label of the new cost that takes this stopped cost's place: a stop stands only when that cost is entered (#2606).
  replacedBy?: string;
}

/** A starter's line as it opens: the household's category, an amount ($0 for the household to fill) and its months */
export interface StarterLine {
  label: string;
  category: string;
  frequency: ScenarioLineFrequency;
  direction: ScenarioLineDirection;
  // Unsigned; direction says which way it goes.
  amount: number;
  // Null: the what-if's first month.
  month: string | null;
  endMonth: string | null;
  replacedBy?: string;
}

/** A starter's line as POST /api/scenarios stores it: signed, in its month */
export interface StarterItem {
  category: string;
  title: string;
  amount: number;
  frequency: ScenarioLineFrequency;
  target_month: string;
  end_month?: string;
}

// "event" happens to the household; "needs-lever" changes what a need costs, stated as a fact (#2579).
export type ScenarioStarterKind = "event" | "needs-lever";

export interface ScenarioStarter<Line = ScenarioStarterLine> {
  key: string;
  kind: ScenarioStarterKind;
  name: string;
  reason: string;
  lines: readonly Line[];
}

/** A starter as it opens from a month: its lines, and those with a category as the what-if's items */
export interface ResolvedScenarioStarter extends ScenarioStarter<StarterLine> {
  items: StarterItem[];
  // The line that opens first, the first new cost still at $0 else the first line at $0, and which way its money goes.
  opens: { title: string; sign: 1 | -1 } | null;
}

const line = (
  label: string,
  category: string,
  frequency: ScenarioLineFrequency,
  direction: ScenarioLineDirection,
  plan: Pick<ScenarioStarterLine, "match" | "fill"> = {},
): ScenarioStarterLine => ({ label, category, frequency, direction, ...plan });

const stops = (label: string, category: string, frequency: ScenarioLineFrequency, match: StarterPlanMatch, replacedBy?: string) =>
  line(label, category, frequency, "in", { match, fill: "stop", ...(replacedBy ? { replacedBy } : {}) });

// No amounts: what an event costs is the household's own (PRODUCT.md › Stance); a lever's come from the household's plan.
export const SCENARIO_STARTERS: readonly ScenarioStarter[] = [
  {
    key: "child",
    kind: "event",
    name: "A child",
    reason: "A new child: a one-time setup, childcare, medical costs and less income during leave.",
    lines: [
      line("One-time setup", "Childcare", "once", "out"),
      line("Childcare", "Childcare", "monthly", "out"),
      line("Medical", "Medical Care", "monthly", "out"),
      line("Less income during leave", "Paycheck", "once", "out"),
    ],
  },
  {
    key: "car",
    kind: "event",
    name: "A car",
    reason: "A car bought or leased: the purchase, a loan or lease payment, insurance, fuel and upkeep.",
    lines: [
      line("Purchase or down payment", "Automotive", "once", "out"),
      line("Loan or lease payment", "Loans", "monthly", "out"),
      line("Insurance", "Insurance", "monthly", "out"),
      line("Fuel", "Gasoline/Fuel", "monthly", "out"),
      line("Upkeep", "Automotive", "yearly", "out"),
    ],
  },
  {
    key: "home",
    kind: "event",
    name: "A home",
    reason: "A home bought: the down payment, then mortgage, insurance, property tax and upkeep in place of rent.",
    lines: [
      line("Down payment and closing costs", "Home Mortgage", "once", "out"),
      line("Mortgage payment", "Home Mortgage", "monthly", "out"),
      line("Home insurance", "Home Insurance", "monthly", "out"),
      line("Property tax", "Taxes", "yearly", "out"),
      line("Upkeep", "Home Maintenance", "monthly", "out"),
      line("Rent no longer paid", "Rent", "monthly", "in"),
    ],
  },
  {
    key: "job-loss",
    kind: "event",
    name: "A job loss",
    reason: "A paycheck that stops for a while: the lost pay, what comes in instead, and health insurance.",
    lines: [
      line("Lost paycheck", "Paycheck", "monthly", "out"),
      line("Severance", "Other Income", "once", "in"),
      line("Unemployment benefits", "Other Income", "monthly", "in"),
      line("Health insurance", "Health Insurance", "monthly", "out"),
    ],
  },
  {
    key: "stopping-work",
    kind: "event",
    name: "Stopping work",
    reason: "Work that stops for good: the paycheck ends, retirement contributions stop, other income starts.",
    lines: [
      line("Paycheck ends", "Paycheck", "monthly", "out"),
      line("Retirement contributions stop", "Retirement Contributions", "monthly", "in"),
      line("Health insurance", "Health Insurance", "monthly", "out"),
      line("Pension or other income", "Other Income", "monthly", "in"),
    ],
  },
  {
    key: "roommate",
    kind: "needs-lever",
    name: "A roommate",
    reason: "Rent a roommate pays, set against the home's cost rather than counted as income.",
    lines: [line("Rent from a roommate", "Rent", "monthly", "in", { match: "home" })],
  },
  {
    key: "cheaper-place",
    kind: "needs-lever",
    name: "A cheaper place",
    reason: "The home's monthly cost stops at today's amount and a new one starts.",
    lines: [stops("Home cost now", "Rent", "monthly", "home", "Home cost at the new place"), line("Home cost at the new place", "Rent", "monthly", "out", { match: "home" })],
  },
  {
    key: "cheaper-car",
    kind: "needs-lever",
    name: "A cheaper car",
    reason: "The car's payment, fuel, insurance and upkeep stop at today's amounts and new ones start.",
    lines: [
      stops("Car payment now", "Automotive", "monthly", "car-payment", "New car payment"),
      stops("Fuel now", "Gasoline/Fuel", "monthly", "fuel", "Fuel for the new car"),
      stops("Car insurance now", "Insurance", "monthly", "car-insurance", "Insurance for the new car"),
      stops("Car upkeep now", "Automotive", "yearly", "car-upkeep", "Upkeep for the new car"),
      line("New car payment", "Automotive", "monthly", "out", { match: "car-payment" }),
      line("Fuel for the new car", "Gasoline/Fuel", "monthly", "out", { match: "fuel" }),
      line("Insurance for the new car", "Insurance", "monthly", "out", { match: "car-insurance" }),
      line("Upkeep for the new car", "Automotive", "yearly", "out", { match: "car-upkeep" }),
    ],
  },
  {
    key: "get-around",
    kind: "needs-lever",
    name: "Another way to get around",
    reason: "The car's payment, fuel, insurance and upkeep end and a transit or bike cost starts.",
    lines: [
      stops("Car payment ends", "Automotive", "monthly", "car-payment"),
      stops("Fuel ends", "Gasoline/Fuel", "monthly", "fuel"),
      stops("Car insurance ends", "Insurance", "monthly", "car-insurance"),
      stops("Car upkeep ends", "Automotive", "yearly", "car-upkeep"),
      line("Transit or bike", "Transportation", "monthly", "out"),
    ],
  },
];
