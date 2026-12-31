import { WANTS_MERCHANTS_SHOWN, type WantsCategory, type WantsMerchant, type WantsWhereItGoes } from "../models/MonthTrends";
import { groupByMerchant } from "../utils/rulePattern";
import { roundMoney } from "../utils/moneyUtils";

/** One Wants charge: a refund comes in as a negative amount */
export interface WantsCharge {
  category: string;
  description: string;
  amount: number;
}

export interface WantsMonthSpend {
  month: string;
  category: string;
  amount: number;
}

const NO_DESCRIPTION = "No description";

const sum = (amounts: number[]): number => amounts.reduce((total, amount) => total + amount, 0);

function byAmount<T extends { amount: number; name?: string; category?: string }>(a: T, b: T): number {
  return b.amount - a.amount || (a.name ?? a.category ?? "").localeCompare(b.name ?? b.category ?? "");
}

// One merchant per vendor as To sort reads it (#1441): its charges net, refunds included; Other is the rest, so the lines add up to the category.
function merchantsOf(charges: WantsCharge[], categoryAmount: number): WantsMerchant[] {
  const shown = groupByMerchant(charges, (charge) => charge.description)
    .map(({ pattern, members }) => ({ name: pattern || NO_DESCRIPTION, amount: roundMoney(sum(members.map((m) => m.amount))), other: false }))
    .filter((merchant) => merchant.amount > 0)
    .sort(byAmount)
    .slice(0, WANTS_MERCHANTS_SHOWN);
  const rest = roundMoney(categoryAmount - sum(shown.map((m) => m.amount)));
  if (rest === 0) return shown;
  return [...shown, { name: rest < 0 ? "Refunds and other" : "Other", amount: rest, other: true }];
}

function averageOf(history: WantsMonthSpend[], months: string[], inCategory: (category: string) => boolean = () => true): number {
  if (months.length === 0) return 0;
  const rows = history.filter((row) => months.includes(row.month) && inCategory(row.category));
  return roundMoney(sum(rows.map((row) => row.amount)) / months.length);
}

const percentOf = (part: number, whole: number): number | null => (whole > 0 ? (part / whole) * 100 : null);

interface Spent {
  category: string;
  rows: WantsCharge[];
  amount: number;
}

interface WantsFigures {
  months: string[];
  history: WantsMonthSpend[];
  total: number;
  averageTotal: number;
}

function wantsRow(category: string, amount: number, average: number, figures: WantsFigures): Omit<WantsCategory, "merchants" | "children"> {
  const share = percentOf(amount, figures.total) ?? 0;
  const averageShare = percentOf(average, figures.averageTotal);
  return { category, amount, share, average, change: roundMoney(amount - average), averageShare, shareChange: averageShare === null ? null : share - averageShare };
}

function leafRow({ category, rows, amount }: Spent, figures: WantsFigures): WantsCategory {
  const average = averageOf(figures.history, figures.months, (name) => name === category);
  return { ...wantsRow(category, amount, average, figures), merchants: merchantsOf(rows, amount), children: [] };
}

// A parent stands as a group when any child has Wants; charges filed on the parent itself sit among its children.
function parentRow(parent: string, members: Spent[], parentOf: (category: string) => string, figures: WantsFigures): WantsCategory {
  const children = members.map((member) => leafRow(member, figures)).sort(byAmount);
  const average = averageOf(figures.history, figures.months, (name) => parentOf(name) === parent);
  if (children.length === 1 && children[0].category === parent) return { ...children[0], ...wantsRow(parent, children[0].amount, average, figures) };
  const amount = roundMoney(sum(children.map((child) => child.amount)));
  return { ...wantsRow(parent, amount, average, figures), merchants: [], children };
}

/** The month's Wants by parent category, largest first: share of Wants, the top merchants, and the change against the average of `months` */
export function whereWantsGo(month: string, months: string[], charges: WantsCharge[], history: WantsMonthSpend[], parents: ReadonlyMap<string, string> = new Map()): WantsWhereItGoes {
  const parentOf = (category: string): string => parents.get(category) ?? category;
  const byCategory = new Map<string, WantsCharge[]>();
  for (const charge of charges) {
    const rows = byCategory.get(charge.category) ?? [];
    rows.push(charge);
    byCategory.set(charge.category, rows);
  }
  const spent = [...byCategory].map(([category, rows]) => ({ category, rows, amount: roundMoney(sum(rows.map((row) => row.amount))) })).filter((c) => c.amount > 0);
  const figures: WantsFigures = { months, history, total: roundMoney(sum(spent.map((c) => c.amount))), averageTotal: averageOf(history, months) };
  const byParent = new Map<string, Spent[]>();
  for (const entry of spent) byParent.set(parentOf(entry.category), [...(byParent.get(parentOf(entry.category)) ?? []), entry]);
  const categories = [...byParent].map(([parent, members]) => parentRow(parent, members, parentOf, figures)).sort(byAmount);
  return { month, months, total: figures.total, categories };
}
