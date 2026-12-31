import { ScenarioRepository } from "../repositories/ScenarioRepository";
import type { RemovedScenarioRepository } from "../repositories/RemovedScenarioRepository";
import { ForecastRepository } from "../repositories/ForecastRepository";
import { Scenario, ScenarioImpact, ScenarioPlanChange, ScenarioPlanState, planWindow } from "../models/Scenario";
import { cardLinkOf, ForecastItem, planItemLabel } from "../models/Forecast";
import { ScenarioLineFrequency } from "../models/ScenarioStarter";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { isValidMonth } from "../utils/validation";
import { forecastAppliesToMonth } from "../utils/forecastApplicability";
import {
  addMonths,
  formatMonthDisplay,
  generateMonths,
  getMonthOffset,
} from "../utils/dateUtils";
import { PLAN_ITEM_CHANGES, type PlanItemChange, type PlanItemReplacement } from "../models/WhatIfPage";
import { alreadyStopped, isCategoryBudget, planItemChangeLine, planItemReplacement, withPermanentEnds } from "./planItemChanges";

const SCENARIO_ITEM_FREQUENCIES: readonly string[] = ["monthly", "quarterly", "yearly", "once"];

export interface ScenarioItemInput {
  category: string;
  amount: number | string | null;
  frequency: ScenarioLineFrequency;
  target_month: string;
  end_month?: string;
  notes?: string;
  title?: string;
}

function planStateOf(scenario: Scenario): ScenarioPlanState {
  return { id: scenario.id, is_active: Boolean(scenario.is_active), plan_from: scenario.plan_from ?? null, plan_until: scenario.plan_until ?? null };
}

export class ScenarioService {
  private repository: ScenarioRepository;
  private forecastRepository: ForecastRepository;

  constructor(
    repository: ScenarioRepository,
    forecastRepository: ForecastRepository,
    private readonly removedScenarios?: RemovedScenarioRepository,
  ) {
    this.repository = repository;
    this.forecastRepository = forecastRepository;
  }

  // ==================== Scenario Management ====================

  /** Get all scenarios */
  async getAllScenarios(): Promise<Scenario[]> {
    return await this.repository.getAllScenarios();
  }

  /** Get active scenarios only */
  async getActiveScenarios(): Promise<Scenario[]> {
    return await this.repository.getActiveScenarios();
  }

  /** Get a specific scenario by ID */
  async getScenarioById(id: number): Promise<Scenario | null> {
    return await this.repository.getScenarioById(id);
  }

  /** Get a scenario with all its forecast items */
  async getScenarioWithItems(
    id: number
  ): Promise<{ scenario: Scenario; items: ForecastItem[] } | null> {
    const scenario = await this.repository.getScenarioById(id);
    if (!scenario) {
      return null;
    }
    const items = await this.forecastRepository.getByScenario(id);
    return { scenario, items };
  }

  /** Get a scenario with all its forecast items expanded for display */
  async getScenarioWithExpandedItems(
    id: number
  ): Promise<{ scenario: Scenario; items: ForecastItem[] } | null> {
    const scenarioWithItems = await this.getScenarioWithItems(id);
    if (!scenarioWithItems) {
      return null;
    }

    const { scenario, items } = scenarioWithItems;

    // Generate all months in the scenario range
    const endMonth = scenario.end_month || getMonthOffset(36); // Default to 36 months if no end
    const months = generateMonths(scenario.start_month, 100).filter(
      (month) => month >= scenario.start_month && month <= endMonth
    );

    // Expand each item into all applicable months
    const expandedItems: ForecastItem[] = [];
    items.forEach((item) => {
      const expanded = this.expandScenarioItem(
        item,
        scenario.start_month,
        months,
        scenario.end_month
      );
      expandedItems.push(...expanded);
    });

    return {
      scenario,
      items: expandedItems,
    };
  }

  /** Create a new scenario */
  async createScenario(
    name: string,
    description: string | undefined,
    is_active: boolean,
    start_month: string,
    end_month?: string
  ): Promise<Scenario> {
    this.validateScenarioRange(start_month, end_month);
    return await this.repository.createScenario(
      name,
      description,
      is_active,
      start_month,
      end_month
    );
  }

  /** Create a scenario and its lines together: every line is checked before anything is stored (#2303) */
  async createScenarioWithItems(
    scenario: { name: string; description?: string; is_active: boolean; start_month: string; end_month?: string },
    items: ScenarioItemInput[],
  ): Promise<Scenario> {
    this.validateScenarioRange(scenario.start_month, scenario.end_month);
    items.forEach((item) => this.validateScenarioItem(item, scenario.start_month, scenario.end_month));
    const created = await this.createScenario(
      scenario.name,
      scenario.description,
      scenario.is_active,
      scenario.start_month,
      scenario.end_month,
    );
    try {
      for (const item of items) {
        await this.forecastRepository.create(
          item.category,
          Number(item.amount),
          item.frequency,
          item.notes,
          item.target_month,
          created.id,
          undefined,
          undefined,
          item.end_month || undefined,
          undefined,
          item.title,
        );
      }
    } catch (error) {
      await this.repository.deleteScenario(created.id);
      throw error;
    }
    return created;
  }

  private validateScenarioRange(start_month: string, end_month?: string): void {
    if (!isValidMonth(start_month)) {
      throw new ValidationError("Invalid start_month format. Expected YYYY-MM");
    }
    if (end_month && !isValidMonth(end_month)) {
      throw new ValidationError("Invalid end_month format. Expected YYYY-MM");
    }
    if (end_month && end_month < start_month) {
      throw new ValidationError("Until must be the From month or later");
    }
  }

  private validateScenarioItem(item: ScenarioItemInput, start_month: string, end_month?: string): void {
    if (!item || typeof item !== "object") throw new ValidationError("Each line needs a category, an amount and a month");
    const name = (typeof item.title === "string" && item.title) || (typeof item.notes === "string" && item.notes) || item.category || "A line";
    if (typeof item.category !== "string" || !item.category) throw new ValidationError(`${name}: choose a category`);
    if (item.notes !== undefined && typeof item.notes !== "string") throw new ValidationError(`${name}: matching text must be text`);
    if (item.title !== undefined && typeof item.title !== "string") throw new ValidationError(`${name}: title must be text`);
    if (item.amount === "" || item.amount === null || !Number.isFinite(Number(item.amount))) {
      throw new ValidationError(`${name}: enter an amount`);
    }
    if (!SCENARIO_ITEM_FREQUENCIES.includes(item.frequency)) {
      throw new ValidationError(`${name}: unknown frequency ${item.frequency}`);
    }
    if (!isValidMonth(item.target_month)) {
      throw new ValidationError(`${name}: invalid month ${item.target_month}`);
    }
    if (item.target_month < start_month || (end_month && item.target_month > end_month)) {
      throw new ValidationError(`${name}: ${item.target_month} is outside the scenario's months`);
    }
    if (item.end_month && (!isValidMonth(item.end_month) || item.end_month < item.target_month)) {
      throw new ValidationError(`${name}: its last month must be a month from ${item.target_month} on`);
    }
  }

  /** Update an existing scenario */
  async updateScenario(
    id: number,
    name: string,
    description: string | undefined,
    is_active: boolean,
    start_month: string,
    end_month?: string
  ): Promise<Scenario | null> {
    this.validateScenarioRange(start_month, end_month);
    return await this.repository.updateScenario(
      id,
      name,
      description,
      is_active,
      start_month,
      end_month
    );
  }

  /** Add what-ifs to the plan from a month: the months before it stay as they were (#2467) */
  async addToPlan(ids: number[], fromMonth: string, thisMonth: string): Promise<ScenarioPlanChange> {
    this.validatePlanMonth(fromMonth, thisMonth);
    if (ids.length === 0) throw new ValidationError("Choose a what-if to add to the plan");
    const whatIfs = await this.existing([...new Set(ids)]);
    for (const whatIf of whatIfs) {
      if (whatIf.is_active) throw new ConflictError(`${whatIf.name} is already in the plan`);
      if (whatIf.end_month && fromMonth > whatIf.end_month) {
        throw new ValidationError(`${whatIf.name} ends in ${formatMonthDisplay(whatIf.end_month, "long")}: pick a month before then`);
      }
    }
    const after = whatIfs.map((whatIf) => ({ id: whatIf.id, is_active: true, plan_from: fromMonth, plan_until: null }));
    await this.repository.setPlanStates(after);
    return { before: whatIfs.map(planStateOf) };
  }

  /** Take a what-if out of the plan from a month; from its first month in the plan it is Trying again (#2467) */
  async takeOutOfPlan(id: number, fromMonth: string, thisMonth: string): Promise<ScenarioPlanChange> {
    this.validatePlanMonth(fromMonth, thisMonth);
    const [whatIf] = await this.existing([id]);
    if (!whatIf.is_active) throw new ConflictError(`${whatIf.name} isn't in the plan`);
    const window = planWindow(whatIf);
    if (window.end && fromMonth > window.end) {
      throw new ValidationError(`${whatIf.name} is in the plan only until ${formatMonthDisplay(window.end, "long")}`);
    }
    const after =
      fromMonth <= window.start
        ? { id, is_active: false, plan_from: null, plan_until: null }
        : { id, is_active: true, plan_from: whatIf.plan_from ?? null, plan_until: addMonths(fromMonth, -1) };
    await this.repository.setPlanStates([after]);
    return { before: [planStateOf(whatIf)] };
  }

  /** The notice's Undo: each what-if goes back to where it was in the plan */
  async undoPlanChange(change: ScenarioPlanChange): Promise<void> {
    const states = Array.isArray(change?.before) ? change.before : [];
    if (states.length === 0) throw new ValidationError("Nothing to undo");
    states.forEach((state) => this.validatePlanState(state));
    await this.existing(states.map((state) => state.id));
    await this.repository.setPlanStates(states);
  }

  private async existing(ids: number[]): Promise<Scenario[]> {
    const found = await Promise.all(ids.map((id) => this.repository.getScenarioById(id)));
    const missing = ids.find((_, i) => !found[i]);
    if (missing !== undefined) throw new NotFoundError(`What-if ${missing}`);
    return found as Scenario[];
  }

  private validatePlanMonth(month: string, thisMonth: string): void {
    if (typeof month !== "string" || !isValidMonth(month)) throw new ValidationError("Pick a month");
    if (month < thisMonth) throw new ValidationError("Pick this month or a later one: the months behind stay as they were");
  }

  private validatePlanState(state: ScenarioPlanState): void {
    const month = (value: unknown) => value === null || (typeof value === "string" && isValidMonth(value));
    const valid = state && Number.isInteger(state.id) && typeof state.is_active === "boolean" && month(state.plan_from) && month(state.plan_until);
    if (!valid) throw new ValidationError("That change can't be undone");
  }

  /** Delete a scenario */
  async deleteScenario(id: number): Promise<boolean> {
    return await this.repository.deleteScenario(id);
  }

  /** Delete a what-if and its lines, kept for the notice's Undo (#2466) */
  async removeScenario(id: number): Promise<void> {
    if (!(await this.removed().removeKeepingSnapshot(id))) throw new NotFoundError(`What-if ${id}`);
  }

  async restoreScenario(id: number): Promise<void> {
    await this.removed().restore(id);
  }

  private removed(): RemovedScenarioRepository {
    if (!this.removedScenarios) throw new Error("ScenarioService needs a RemovedScenarioRepository to remove what-ifs");
    return this.removedScenarios;
  }

  /** A copy to try changes on: Trying, every line with all its fields (#2466) */
  async duplicateScenario(id: number): Promise<Scenario> {
    const original = await this.getScenarioWithItems(id);
    if (!original) throw new NotFoundError(`What-if ${id}`);
    const { scenario, items } = original;
    const copy = await this.createScenario(`${scenario.name} (copy)`, scenario.description, false, scenario.start_month, scenario.end_month ?? undefined);
    for (const item of items) {
      await this.forecastRepository.create(
        item.category,
        item.amount,
        item.frequency,
        item.notes ?? undefined,
        item.target_month ?? undefined,
        copy.id,
        item.forecast_type,
        item.account_type,
        item.end_month ?? undefined,
        item.interval_months ?? null,
        item.title ?? null,
        cardLinkOf(item),
      );
    }
    return copy;
  }

  /** A plan item changes… (#2748): one line sets the plan item against the plan; a change of amount hands back the new line to fill */
  async addPlanItemChange(
    scenarioId: number,
    forecastId: number,
    change: PlanItemChange,
  ): Promise<{ line: ForecastItem; replacement: PlanItemReplacement | null }> {
    if (!PLAN_ITEM_CHANGES.includes(change)) throw new ValidationError("change must be stop or amount");
    const scenario = await this.repository.getScenarioById(scenarioId);
    if (!scenario) throw new NotFoundError(`What-if ${scenarioId}`);
    const plan = await this.planAsItRuns();
    const item = plan.find((planned) => planned.id === forecastId);
    if (!item) throw new NotFoundError("Plan item");
    if (isCategoryBudget(item)) throw new ValidationError(`${planItemLabel(item)} is a category budget: a what-if can't change it yet`);
    const line = planItemChangeLine(item, scenario, change);
    if (!line) throw new ValidationError(`${planItemLabel(item)} doesn't come due while ${scenario.name} runs`);
    await this.refuseSecondStop(item, plan, scenario);
    const created = await this.forecastRepository.create(
      line.category,
      line.amount,
      line.frequency,
      undefined,
      line.target_month,
      scenario.id,
      undefined,
      line.account_type,
      line.end_month ?? undefined,
      line.interval_months,
      line.title,
      line.card_account_id,
    );
    return { line: created, replacement: change === "amount" ? planItemReplacement(item, line, scenario.id) : null };
  }

  private async planAsItRuns(): Promise<ForecastItem[]> {
    const [items, cancellations] = await Promise.all([this.forecastRepository.getAll(), this.forecastRepository.getAllCancellations()]);
    return withPermanentEnds(
      items.filter((item) => !item.scenario_id),
      cancellations,
    );
  }

  private async refuseSecondStop(item: ForecastItem, plan: ForecastItem[], scenario: Scenario): Promise<void> {
    const lines = await this.forecastRepository.getByScenario(scenario.id);
    if (alreadyStopped(item, plan, lines, scenario)) throw new ConflictError(`${scenario.name} already sets ${planItemLabel(item)} against the plan`);
  }

  // ==================== Scenario Item Management ====================

  /** Get all forecast items for a scenario */
  async getScenarioItems(scenarioId: number): Promise<ForecastItem[]> {
    return await this.forecastRepository.getByScenario(scenarioId);
  }

  /** Create a new scenario forecast item */
  async createScenarioItem(
    scenarioId: number,
    category: string,
    amount: number,
    frequency: "monthly" | "quarterly" | "yearly" | "once",
    targetMonth: string,
    notes?: string,
    title?: string
  ): Promise<ForecastItem> {
    // Validate target_month format (YYYY-MM)
    if (!isValidMonth(targetMonth)) {
      throw new ValidationError("Invalid targetMonth format. Expected YYYY-MM");
    }

    // Validate that the scenario exists
    const scenario = await this.repository.getScenarioById(scenarioId);
    if (!scenario) {
      throw new NotFoundError(`What-if ${scenarioId}`);
    }

    // Validate that target_month is within scenario range
    if (targetMonth < scenario.start_month) {
      throw new ValidationError(
        `targetMonth (${targetMonth}) must be after or equal to scenario start_month (${scenario.start_month})`
      );
    }

    if (scenario.end_month && targetMonth > scenario.end_month) {
      throw new ValidationError(
        `targetMonth (${targetMonth}) must be before or equal to scenario end_month (${scenario.end_month})`
      );
    }

    return await this.forecastRepository.create(
      category,
      amount,
      frequency,
      notes,
      targetMonth,
      scenarioId,
      undefined,
      undefined,
      undefined,
      undefined,
      title
    );
  }

  /** Get all active scenario forecasts for a specific month */
  async getActiveScenarioForecastsForMonth(month: string): Promise<
    Array<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >
  > {
    return this.repository.getActiveScenarioForecastsForMonth(month);
  }

  // ==================== Scenario Analysis ====================

  /** Get all scenario impacts for a specific month (for integration with forecast) */
  async getScenarioImpactsForMonth(month: string): Promise<ScenarioImpact[]> {
    // Get all active scenario forecast items with their scenario details
    const allItems =
      await this.repository.getAllActiveScenarioForecastsWithScenarios();

    // Expand recurring items and filter for the requested month
    const impacts: ScenarioImpact[] = [];

    for (const item of allItems) {
      // Check if this item applies to the requested month
      if (
        forecastAppliesToMonth(
          item,
          month,
          item.scenario_start_month,
          item.scenario_end_month || undefined
        )
      ) {
        impacts.push({
          scenario_id: item.scenario_id!,
          scenario_name: item.scenario_name || "",
          month: month,
          category: item.category,
          amount: item.amount,
        });
      }
    }

    return impacts;
  }

  // ==================== Helper Methods ====================

  /** Expand a recurring forecast item into all applicable months */
  private expandScenarioItem(
    item: ForecastItem,
    scenarioStartMonth: string,
    months: string[],
    scenarioEndMonth?: string
  ): Array<ForecastItem & { target_month: string }> {
    return months
      .filter((month) =>
        forecastAppliesToMonth(
          item,
          month,
          scenarioStartMonth,
          scenarioEndMonth
        )
      )
      .map((month) => ({
        ...item,
        target_month: month, // Override with the actual month this occurrence applies to
      }));
  }
}
