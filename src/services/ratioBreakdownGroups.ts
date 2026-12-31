import { roundMoney } from "../utils/moneyUtils";
import type { RatioBreakdown, RatioBreakdownBucket, RatioBreakdownPart, RatioTrendPoint } from "../models/BudgetRatio";

const sum = (amounts: number[]): number => roundMoney(amounts.reduce((total, amount) => total + amount, 0));

const byAmount = (a: RatioBreakdownPart, b: RatioBreakdownPart): number => b.amount - a.amount || a.category.localeCompare(b.category);

function summedTrend(children: RatioBreakdownPart[]): RatioTrendPoint[] | undefined {
  const trends = children.flatMap((child) => (child.trend ? [child.trend] : []));
  if (trends.length === 0) return undefined;
  return trends[0].map((point, i) => ({ month: point.month, amount: sum(trends.map((trend) => trend[i]?.amount ?? 0)) }));
}

function optionalSum(children: RatioBreakdownPart[], pick: (part: RatioBreakdownPart) => number | undefined): number | undefined {
  const figures = children.flatMap((child) => pick(child) ?? []);
  return figures.length === 0 ? undefined : sum(figures);
}

function parentRow(parent: string, members: RatioBreakdownPart[]): RatioBreakdownPart {
  const children = [...members].sort(byAmount);
  if (children.length === 1 && children[0].category === parent) return children[0];
  const row: RatioBreakdownPart = { category: parent, amount: sum(children.map((child) => child.amount)), children };
  const trend = summedTrend(children);
  const recurring = optionalSum(children, (child) => child.recurring);
  const typical = optionalSum(children, (child) => child.typical);
  return { ...row, ...(trend && { trend }), ...(recurring !== undefined && { recurring }), ...(typical !== undefined && { typical }) };
}

function groupsOf(parts: RatioBreakdownPart[], parents: ReadonlyMap<string, string>): RatioBreakdownPart[] {
  const byParent = new Map<string, RatioBreakdownPart[]>();
  for (const part of parts) {
    const parent = parents.get(part.category) ?? part.category;
    byParent.set(parent, [...(byParent.get(parent) ?? []), part]);
  }
  return [...byParent].map(([parent, members]) => parentRow(parent, members)).sort(byAmount);
}

/** Each bucket's parts rolled up under their parent category as `groups`; the flat `parts` stay for the readings (#2766) */
export function groupBreakdown(breakdown: RatioBreakdown, parents: ReadonlyMap<string, string>): RatioBreakdown {
  const grouped = (bucket: RatioBreakdownBucket): RatioBreakdownBucket => ({ ...bucket, groups: groupsOf(bucket.parts, parents) });
  return { ...breakdown, buckets: breakdown.buckets.map(grouped) };
}
