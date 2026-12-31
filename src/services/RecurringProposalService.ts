import type { ForecastService } from "./ForecastService";
import type { ReviewCountCache } from "./ReviewCountCache";
import type { CategoryService } from "./CategoryService";
import type { RecurringProposalRepository } from "../repositories/RecurringProposalRepository";
import type { ForecastInput } from "../models/Forecast";
import type { RecurringAcceptResult, RecurringProposal, UnplannedRecurring } from "../models/RecurringProposal";
import { addMonths, getCurrentMonth, getMonthStartDate } from "../utils/dateUtils";
import { RECURRING_HISTORY_MONTHS, budgetedCategoryKeys, detectRecurring, isCoveredByPlan } from "./recurringDetection";
import { unplannedChargeIds, unplannedRecurring } from "./unplannedRecurring";

function toForecastInput(proposal: RecurringProposal): ForecastInput {
  return {
    category: proposal.category,
    amount: proposal.amount,
    frequency: proposal.frequency,
    notes: proposal.label,
    target_month: proposal.startMonth,
    account_type: proposal.accountType,
  };
}

/** Recurring items read from imported history, offered for the plan; only accept() and dismiss() write (#507). */
export class RecurringProposalService {
  constructor(
    private readonly repository: RecurringProposalRepository,
    private readonly forecastService: ForecastService,
    private readonly categoryService: CategoryService,
    private readonly cache?: Pick<ReviewCountCache, "read">,
  ) {}

  /** What the history repeats that the plan does not cover yet and the household has not dismissed. */
  async proposals(currentMonth: string = getCurrentMonth()): Promise<RecurringProposal[]> {
    if (!this.cache) return this.detect(currentMonth);
    const kept = await this.cache.read(`recurring:${currentMonth}`, () => this.detect(currentMonth));
    return [...kept];
  }

  private async detect(currentMonth: string): Promise<RecurringProposal[]> {
    const since = getMonthStartDate(addMonths(currentMonth, -RECURRING_HISTORY_MONTHS));
    const [history, dismissed, plan, categories] = await Promise.all([
      this.repository.history(since),
      this.repository.dismissedKeys(),
      this.forecastService.getUnlinkedForecasts(),
      this.categoryService.getAllCategories(),
    ]);
    const budgeted = budgetedCategoryKeys(
      categories,
      plan.filter((item) => item.forecast_type === "category").map((item) => item.category),
    );
    return detectRecurring(history, currentMonth).filter(
      (proposal) => !dismissed.has(proposal.key) && !isCoveredByPlan(proposal, plan, budgeted),
    );
  }

  /** The reading beside the check-in: recurring charges no plan item covers, or null when there is nothing worth saying (#1469). */
  async unplannedReading(currentMonth: string = getCurrentMonth()): Promise<UnplannedRecurring | null> {
    return unplannedRecurring(await this.proposals(currentMonth));
  }

  /** The transactions behind the reading's parts for these categories. */
  async unplannedChargeIds(categories: string[], currentMonth: string = getCurrentMonth()): Promise<number[]> {
    return unplannedChargeIds(await this.proposals(currentMonth), categories);
  }

  /** Adds the posted proposals still on offer, all or none, re-read against the plan as it is now. */
  async accept(keys: string[], currentMonth: string = getCurrentMonth()): Promise<RecurringAcceptResult> {
    const wanted = new Set(keys);
    const chosen = (await this.proposals(currentMonth)).filter((proposal) => wanted.has(proposal.key));
    if (chosen.length === 0) return { createdIds: [] };
    const created = await this.forecastService.createForecastItems(chosen.map(toForecastInput));
    return { createdIds: created.map((item) => item.id) };
  }

  /** Removes the items an accept added; how many were still there. */
  async undo(createdIds: number[]): Promise<number> {
    return await this.forecastService.deleteForecastItems(createdIds);
  }

  async dismiss(key: string): Promise<void> {
    await this.repository.dismiss(key);
  }

  async restore(key: string): Promise<void> {
    await this.repository.restore(key);
  }
}
