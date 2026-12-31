import { isClosed, type Account } from "../models/Account";
import type { ForecastInput, ForecastItem } from "../models/Forecast";
import {
  MAX_GOAL_NAME_LENGTH,
  type GoalPreview,
  type GoalRestatement,
  type SavingsGoal,
  type SavingsGoalInput,
  type SavingsGoalView,
} from "../models/SavingsGoal";
import { NotFoundError, ValidationError } from "../errors/AppError";
import type { SavingsGoalRepository, GoalSavings } from "../repositories/SavingsGoalRepository";
import type { AccountService } from "./AccountService";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { ForecastService } from "./ForecastService";
import { SAVINGS_BUCKET } from "./defaultCategoryBuckets";
import { goalProgress, monthlyToReach, nextContributionMonth } from "./savingsGoalPlan";
import { formatMonthDisplay, monthsBetween } from "../utils/dateUtils";
import { isValidMonth } from "../utils/validation";

const NO_SAVINGS: GoalSavings = { saved: 0, contributedThisMonth: false };

function planInput(input: SavingsGoalInput, monthly: number, startMonth: string, endMonth: string): ForecastInput {
  return {
    category: input.category,
    amount: -monthly,
    frequency: "monthly",
    notes: input.name.trim(),
    target_month: startMonth,
    end_month: endMonth,
    forecast_type: "transaction",
    account_type: "cash",
  };
}

function asInput(item: ForecastItem): ForecastInput {
  return {
    category: item.category,
    amount: item.amount,
    frequency: item.frequency,
    notes: item.notes,
    target_month: item.target_month,
    scenario_id: item.scenario_id ?? undefined,
    forecast_type: item.forecast_type,
    account_type: item.account_type,
    end_month: item.end_month,
    interval_months: item.interval_months,
  };
}

export class SavingsGoalService {
  constructor(
    private repository: SavingsGoalRepository,
    private forecastService: ForecastService,
    private budgetRuleService: BudgetRuleService,
    private accountService: AccountService,
  ) {}

  /** The Savings bucket's categories a goal's plan item can take, Savings itself first */
  async savingsCategories(): Promise<string[]> {
    const names = [...(await this.budgetRuleService.getSavingsBuckets()).savings].sort((a, b) => a.localeCompare(b));
    return names.sort((a, b) => Number(b === SAVINGS_BUCKET) - Number(a === SAVINGS_BUCKET));
  }

  async openAccounts(): Promise<Account[]> {
    return (await this.accountService.getAllAccounts()).filter((account) => !isClosed(account));
  }

  async list(currentMonth: string): Promise<SavingsGoalView[]> {
    const [goals, accounts] = await Promise.all([this.repository.getAll(), this.accountService.getAllAccounts()]);
    const forecastIds = goals.flatMap((goal) => (goal.forecast_id ? [goal.forecast_id] : []));
    const [savings, items] = await Promise.all([
      this.repository.savingsByForecast(forecastIds, currentMonth),
      Promise.all(forecastIds.map((id) => this.forecastService.getForecastItem(id))),
    ]);
    const itemsById = new Map(items.flatMap((item) => (item ? [[item.id, item] as const] : [])));
    const accountNames = new Map(accounts.map((account) => [account.id, account.name]));
    return goals.map((goal) => {
      const item = goal.forecast_id ? (itemsById.get(goal.forecast_id) ?? null) : null;
      const { saved, contributedThisMonth } = (goal.forecast_id && savings.get(goal.forecast_id)) || NO_SAVINGS;
      return {
        goal,
        category: item?.category ?? null,
        accountName: goal.account_id ? (accountNames.get(goal.account_id) ?? null) : null,
        progress: goalProgress({ amount: goal.amount, saved, contributedThisMonth, currentMonth, planItem: item }),
      };
    });
  }

  /** The monthly amount that reaches the goal; for a saved goal, what is left from its next month to contribute */
  async preview(input: Pick<SavingsGoalInput, "amount" | "target_month">, currentMonth: string, goalId?: number): Promise<GoalPreview> {
    const { remaining, firstMonth } = goalId ? await this.remainingFor(await this.require(goalId), input.amount, currentMonth) : { remaining: input.amount, firstMonth: currentMonth };
    return {
      monthly: monthlyToReach(Math.max(remaining, 0), firstMonth, input.target_month),
      firstMonth,
      months: monthsBetween(firstMonth, input.target_month) + 1,
    };
  }

  async create(input: SavingsGoalInput, currentMonth: string): Promise<SavingsGoal> {
    await this.validate(input, currentMonth);
    const monthly = monthlyToReach(input.amount, currentMonth, input.target_month)!;
    const item = await this.forecastService.createForecastItem(planInput(input, monthly, currentMonth, input.target_month));
    try {
      const id = await this.repository.create(this.fields(input, item.id));
      return (await this.repository.getById(id))!;
    } catch (err) {
      await this.forecastService.deleteForecastItem(item.id);
      throw err;
    }
  }

  /** What saving these fields does to the plan item; a change to anything but the amount or month restates nothing */
  async restatement(id: number, input: SavingsGoalInput, currentMonth: string): Promise<GoalRestatement> {
    const goal = await this.require(id);
    const item = await this.planItemOf(goal);
    const restates = !item || input.amount !== goal.amount || input.target_month !== goal.target_month;
    const { remaining, firstMonth, saved } = await this.remainingFor(goal, input.amount, currentMonth);
    await this.validate(input, restates ? firstMonth : null, item?.category);
    if (restates && remaining <= 0) {
      throw new ValidationError(`Saved so far is $${saved.toFixed(2)}, which already covers this amount`);
    }
    const from = { monthly: item ? Math.abs(item.amount) : null, endMonth: item?.end_month ?? null };
    if (!restates) return { changes: false, from, to: { monthly: from.monthly!, endMonth: from.endMonth ?? input.target_month } };
    return { changes: true, from, to: { monthly: monthlyToReach(remaining, firstMonth, input.target_month)!, endMonth: input.target_month } };
  }

  async update(id: number, input: SavingsGoalInput, currentMonth: string): Promise<SavingsGoal> {
    const restatement = await this.restatement(id, input, currentMonth);
    const goal = await this.require(id);
    const item = await this.planItemOf(goal);
    let forecastId = item?.id ?? null;
    if (!item) {
      const firstMonth = (await this.remainingFor(goal, input.amount, currentMonth)).firstMonth;
      forecastId = (await this.forecastService.createForecastItem(planInput(input, restatement.to.monthly, firstMonth, input.target_month))).id;
    } else {
      const amount = restatement.changes ? -restatement.to.monthly : item.amount;
      const endMonth = restatement.changes ? restatement.to.endMonth : item.end_month;
      await this.forecastService.updateForecastItem(item.id, { ...asInput(item), category: input.category, notes: input.name.trim(), amount, end_month: endMonth });
    }
    await this.repository.update(id, this.fields(input, forecastId));
    return (await this.repository.getById(id))!;
  }

  // The plan item goes first, so a failed delete leaves the goal and its plan item as they were.
  async delete(id: number, { keepPlanItem }: { keepPlanItem: boolean }): Promise<void> {
    const goal = await this.require(id);
    if (!keepPlanItem && goal.forecast_id) await this.forecastService.deleteForecastItem(goal.forecast_id);
    await this.repository.delete(id);
  }

  private fields(input: SavingsGoalInput, forecastId: number | null): Omit<SavingsGoal, "id"> {
    return { name: input.name.trim(), amount: input.amount, target_month: input.target_month, account_id: input.account_id, forecast_id: forecastId };
  }

  private async require(id: number): Promise<SavingsGoal> {
    const goal = await this.repository.getById(id);
    if (!goal) throw new NotFoundError("Savings goal", id);
    return goal;
  }

  private async planItemOf(goal: SavingsGoal): Promise<ForecastItem | null> {
    return goal.forecast_id ? this.forecastService.getForecastItem(goal.forecast_id) : null;
  }

  private async remainingFor(goal: SavingsGoal, amount: number, currentMonth: string) {
    const savings = goal.forecast_id ? (await this.repository.savingsByForecast([goal.forecast_id], currentMonth)).get(goal.forecast_id) : undefined;
    const { saved, contributedThisMonth } = savings ?? NO_SAVINGS;
    return { saved, remaining: amount - saved, firstMonth: nextContributionMonth(currentMonth, contributedThisMonth) };
  }

  // firstMonth null skips the month check: a rename keeps a goal whose month has passed.
  private async validate(input: SavingsGoalInput, firstMonth: string | null, keptCategory?: string): Promise<void> {
    const name = input.name.trim();
    if (!name) throw new ValidationError("Name the goal");
    if (name.length > MAX_GOAL_NAME_LENGTH) throw new ValidationError(`A goal's name takes up to ${MAX_GOAL_NAME_LENGTH} characters`);
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new ValidationError("The amount must be more than $0");
    if (!isValidMonth(input.target_month)) throw new ValidationError("Pick the month to reach the goal by");
    if (firstMonth && input.target_month < firstMonth) {
      throw new ValidationError(`Pick a month from ${formatMonthDisplay(firstMonth)} on`);
    }
    if (input.category !== keptCategory && !(await this.savingsCategories()).includes(input.category)) {
      throw new ValidationError("Pick a category in your Savings bucket");
    }
    if (input.account_id !== null && !(await this.accountService.getAccountById(input.account_id))) {
      throw new ValidationError("Pick one of your accounts, or none");
    }
  }
}
