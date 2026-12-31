/** Set, edit and remove a category budget from Days (docs/CATEGORY_FORECASTS_DAYS_SPEC.md) */

import { ForecastItem } from "../models/Forecast";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { RemovedForecastRepository } from "../repositories/RemovedForecastRepository";
import { CategoryReconciliation, CategoryBudget, isActiveBudget } from "../models/Reconciliation";
import { CategoryWithPath } from "../models/Category";
import { buildIncomeCategorySet } from "../utils/CategoryClassificationUtils";
import { addMonths } from "../utils/dateUtils";
import {
  BUDGET_SEED_LOOKBACK_MONTHS,
  BudgetSeed,
  DEFAULT_BUDGET_FREQUENCY,
  seedBudgetAmount,
} from "../utils/budgetSeed";
import { CategoryService } from "./CategoryService";
import { ForecastService } from "./ForecastService";
import { ReconciliationService } from "./ReconciliationService";

export const BUDGET_FREQUENCIES = ["monthly", "quarterly", "yearly"] as const;
export type BudgetFrequency = (typeof BUDGET_FREQUENCIES)[number];

/** amount is spending, entered positive; the forecast stores it negative. */
export interface BudgetInput {
  amount: number;
  frequency?: string;
  notes?: string;
}

function toSpending(
  input: BudgetInput,
  fallbackFrequency: string = DEFAULT_BUDGET_FREQUENCY,
): { amount: number; frequency: BudgetFrequency; notes?: string } {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ValidationError("Enter a budget amount above zero");
  }
  const frequency = (input.frequency || fallbackFrequency) as BudgetFrequency;
  if (!BUDGET_FREQUENCIES.includes(frequency)) {
    throw new ValidationError(`Frequency must be one of: ${BUDGET_FREQUENCIES.join(", ")}`);
  }
  const notes = input.notes?.trim() || undefined;
  return { amount: 0 - amount, frequency, notes };
}

/** Whether a category's charges are covered this month; category names the budget's owner, which may be an ancestor. */
export type BudgetCoverage =
  | { kind: "budgeted"; amount: number; frequency: CategoryBudget["frequency"]; category: string }
  | { kind: "paused"; category: string; reason: "delayed" | "cancelled" }
  | { kind: "none" }
  | { kind: "income" };

function pathNames(tree: CategoryWithPath[], name: string, trail: string[] = []): string[] | null {
  for (const node of tree) {
    const here = [...trail, node.name];
    if (node.name === name) return here;
    const found = pathNames(node.children ?? [], name, here);
    if (found) return found;
  }
  return null;
}

/** Where a category's budget sits among others (#2556): what its own covers, or the parent budget a new one comes out of */
export interface BudgetNesting {
  // The nearest subcategories down each branch whose own budget in effect holds their charges.
  heldElsewhere: string[];
  // What the category's own budget covers beside them: subcategories without one, then "<category> itself".
  covers: string[];
  // The nearest ancestor's budget in effect, when the category has none of its own; amount is spending, positive.
  parent?: { category: string; forecastId: number; amount: number; frequency: CategoryBudget["frequency"] };
}

/** The offer after a removal: raise the parent budget by the removed amount from `from` on; amounts are spending, positive */
export interface BudgetGiveBack {
  category: string;
  // The parent as the user saw it while the removed budget held its piece.
  name: string;
  forecastId: number;
  amount: number;
  raisedTo: number;
  from: string;
}

function findNode(tree: CategoryWithPath[], name: string): CategoryWithPath | null {
  for (const node of tree) {
    if (node.name === name) return node;
    const found = findNode(node.children ?? [], name);
    if (found) return found;
  }
  return null;
}

function heldBelow(node: CategoryWithPath, active: Map<string, CategoryBudget>): string[] {
  return (node.children ?? []).flatMap((child) => (active.has(child.name) ? [child.name] : heldBelow(child, active)));
}

function budgetsByCategory(
  nodes: CategoryReconciliation[],
  found = new Map<string, CategoryBudget>(),
): Map<string, CategoryBudget> {
  for (const node of nodes) {
    if (node.budget) found.set(node.category, node.budget);
    budgetsByCategory(node.children ?? [], found);
  }
  return found;
}

export class CategoryBudgetService {
  constructor(
    private forecastService: ForecastService,
    private categoryService: CategoryService,
    private transactionRepo: TransactionRepository,
    private reconciliationService: ReconciliationService,
    private removedForecasts: RemovedForecastRepository,
  ) {}

  /** This month's spending for the category and its children, else the lookback average, else none; leaveOut's subtrees don't count. */
  async getSeed(category: string, month: string, accountTypes?: string[], leaveOut: string[] = []): Promise<BudgetSeed> {
    const left = new Set((await Promise.all(leaveOut.map((name) => this.categoryNames(name)))).flat());
    const categories = (await this.categoryNames(category)).filter((name) => !left.has(name));
    const spend = async (from: string, to: string) =>
      0 - (await this.transactionRepo.sumAmountByCategories(categories, from, to, accountTypes));
    const [thisMonth, lookback] = await Promise.all([
      spend(month, month),
      spend(addMonths(month, -BUDGET_SEED_LOOKBACK_MONTHS), addMonths(month, -1)),
    ]);
    return seedBudgetAmount(thisMonth, lookback);
  }

  /** A budget on an ancestor covers the category too, as reconciliation does; an active budget beats a paused one. */
  async getCoverage(category: string, month: string, accountTypes?: string[]): Promise<BudgetCoverage> {
    const tree = await this.categoryService.getCategoryTree();
    if (buildIncomeCategorySet(tree).has(category)) return { kind: "income" };
    const owners = budgetsByCategory(
      await this.reconciliationService.getCategoryReconciliation(month, accountTypes),
    );
    const chain = (pathNames(tree, category) ?? [category]).reverse();
    const budgeted = chain.filter((name) => owners.has(name));
    const active = budgeted.find((name) => isActiveBudget(owners.get(name)!));
    if (active) {
      const { amount, frequency } = owners.get(active)!;
      return { kind: "budgeted", amount: 0 - amount, frequency, category: active };
    }
    if (budgeted.length === 0) return { kind: "none" };
    const owner = budgeted[0];
    return { kind: "paused", category: owner, reason: owners.get(owner)!.cancelled ? "cancelled" : "delayed" };
  }

  async getNesting(category: string, month: string, accountTypes?: string[]): Promise<BudgetNesting> {
    const tree = await this.categoryService.getCategoryTree();
    const owners = budgetsByCategory(
      await this.reconciliationService.getCategoryReconciliation(month, accountTypes),
    );
    const active = new Map([...owners].filter(([, budget]) => isActiveBudget(budget)));
    const node = findNode(tree, category);
    const heldElsewhere = node ? heldBelow(node, active) : [];
    const held = new Set(heldElsewhere);
    const covers = [
      ...(node?.children ?? []).map((child) => child.name).filter((name) => !held.has(name)),
      `${category} itself`,
    ];
    if (owners.has(category)) return { heldElsewhere, covers };
    const ancestor = (pathNames(tree, category) ?? []).slice(0, -1).reverse().find((name) => active.has(name));
    // Lowering takes a monthly amount off a monthly budget; other periods fall due in different months.
    if (!ancestor || active.get(ancestor)!.frequency !== "monthly") return { heldElsewhere, covers };
    const budget = active.get(ancestor)!;
    return {
      heldElsewhere,
      covers,
      parent: { category: ancestor, forecastId: budget.forecast_id, amount: 0 - budget.amount, frequency: budget.frequency },
    };
  }

  /** The budget starts in the month it was set from; lowerParent takes its amount off the nearest parent budget from then on. */
  async setBudget(
    month: string,
    input: BudgetInput & { category: string; lowerParent?: boolean },
    accountTypes?: string[],
  ): Promise<ForecastItem> {
    if (!input.category) throw new ValidationError("Category is required");
    const { amount, frequency, notes } = toSpending(input);
    if (await this.hasBudgetInMonth(input.category, month)) {
      throw new ConflictError(`${input.category} already has a budget in ${month}`);
    }
    const lowered = input.lowerParent ? await this.loweredParent(input.category, month, amount, frequency, accountTypes) : null;
    const change = lowered ? await this.forecastService.changeAmountFrom(lowered.forecastId, month, lowered.amount) : null;
    try {
      return await this.forecastService.createForecastItem({
        category: input.category,
        amount,
        frequency,
        notes,
        target_month: month,
        forecast_type: "category",
      });
    } catch (err) {
      if (lowered && change) await this.forecastService.undoChangeAmountFrom(lowered.forecastId, change);
      throw err;
    }
  }

  // Checked before anything is saved, so a refusal leaves both budgets as they were.
  private async loweredParent(
    category: string,
    month: string,
    amount: number,
    frequency: BudgetFrequency,
    accountTypes?: string[],
  ): Promise<{ forecastId: number; amount: number }> {
    const { parent } = await this.getNesting(category, month, accountTypes);
    if (!parent) throw new ValidationError(`${category} has no parent budget to lower`);
    const name = `${parent.category}, other`;
    if (frequency !== "monthly") {
      throw new ValidationError(`Only a monthly budget can lower ${name}; keep ${name} or make this one monthly`);
    }
    const remaining = Math.round((parent.amount + amount) * 100) / 100;
    if (remaining <= 0) {
      throw new ValidationError(`Lowering ${name} by this amount leaves nothing; keep it or lower it on its own`);
    }
    return { forecastId: parent.forecastId, amount: 0 - remaining };
  }

  async getBudget(id: number): Promise<ForecastItem> {
    const item = await this.forecastService.getForecastItem(id);
    if (!item || item.forecast_type !== "category") {
      throw new NotFoundError("Category budget", id);
    }
    return item;
  }

  /** Category, start and end month, scenario and account type stay as they were. */
  async updateBudget(id: number, input: BudgetInput): Promise<ForecastItem> {
    const item = await this.getBudget(id);
    const { amount, frequency, notes } = toSpending(input, item.frequency);
    const updated = await this.forecastService.updateForecastItem(id, {
      category: item.category,
      amount,
      frequency,
      notes,
      target_month: item.target_month,
      scenario_id: item.scenario_id,
      forecast_type: "category",
      account_type: item.account_type,
      end_month: item.end_month,
    });
    if (!updated) throw new NotFoundError("Category budget", id);
    return updated;
  }

  /** reopened counts the month's charges under the category that need review once it is gone; null if unknown. giveBack offers the removed amount to the parent budget (#2563). */
  async removeBudget(
    id: number,
    month: string,
    accountTypes?: string[],
  ): Promise<{ item: ForecastItem; reopened: number | null; giveBack?: BudgetGiveBack }> {
    const item = await this.getBudget(id);
    if (!(await this.removedForecasts.removeKeepingSnapshot(id))) {
      throw new NotFoundError("Category budget", id);
    }
    const giveBack = await this.givingBack(item, month, accountTypes);
    return {
      item,
      reopened: await this.openChargesIn(item.category, month, accountTypes),
      ...(giveBack && { giveBack }),
    };
  }

  // Whether the budget lowered the parent is not recorded, so any monthly budget under a monthly parent gets the offer; taking it is the user's call.
  private async givingBack(item: ForecastItem, month: string, accountTypes?: string[]): Promise<BudgetGiveBack | null> {
    if (item.frequency !== "monthly") return null;
    try {
      const { parent } = await this.getNesting(item.category, month, accountTypes);
      if (!parent) return null;
      const amount = 0 - item.amount;
      return {
        category: parent.category,
        name: `${parent.category}, other`,
        forecastId: parent.forecastId,
        amount,
        raisedTo: Math.round((parent.amount + amount) * 100) / 100,
        from: month,
      };
    } catch (err) {
      console.error("Working out the parent budget a removed budget could go back to failed:", err);
      return null;
    }
  }

  /** Undo of removeBudget: the same budget, id and links back, or a ConflictError and nothing changed. */
  async restoreBudget(id: number, month: string): Promise<{ item: ForecastItem }> {
    await this.removedForecasts.restore(id, async (forecast) => {
      const category = String(forecast.category);
      if (await this.hasBudgetInMonth(category, month)) {
        throw new ConflictError(`${category} has a new budget since, so the removed one can't come back`);
      }
    });
    return { item: await this.getBudget(id) };
  }

  // The budget is already gone, so a failed count must not hide the removal (and its Undo) from the caller.
  private async openChargesIn(
    category: string,
    month: string,
    accountTypes?: string[],
  ): Promise<number | null> {
    try {
      const categories = new Set(await this.categoryNames(category));
      const reconciliation = await this.reconciliationService.getMonthlyReconciliation(
        month,
        accountTypes,
      );
      return reconciliation.unmatched_transactions.filter((t) => categories.has(t.category)).length;
    } catch (err) {
      console.error("Counting the charges a removed budget re-opened failed:", err);
      return null;
    }
  }

  private async hasBudgetInMonth(category: string, month: string): Promise<boolean> {
    const { income, expenses } = await this.forecastService.getMonthlyForecast(month);
    return [...income.items, ...expenses.items].some(
      (f) => f.forecast_type === "category" && f.category === category,
    );
  }

  private async categoryNames(category: string): Promise<string[]> {
    const names = await this.categoryService.getAllDescendantCategoryNames(category);
    return names.length > 0 ? names : [category];
  }
}
