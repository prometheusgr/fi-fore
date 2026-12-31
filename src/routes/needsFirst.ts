import { Request } from "express";
import { servicesFor } from "../core/requestServices";
import { UserPreferenceService } from "../services/UserPreferenceService";
import { dismissNeedsFirst, loadNeedsFirst, MixPeriodMonths, NeedsFirstReading } from "../services/needsFirstReading";
import { getCurrentMonth } from "../utils/dateUtils";

function preferencesFor(req: Request): UserPreferenceService {
  return servicesFor(req).get("userPreferenceService");
}

export function needsFirstFor(req: Request, period: MixPeriodMonths): Promise<NeedsFirstReading | null> {
  const budgetRules = servicesFor(req).get("budgetRuleService");
  return loadNeedsFirst(preferencesFor(req), budgetRules, period, getCurrentMonth());
}

export function dismissNeedsFirstFor(req: Request): Promise<void> {
  return dismissNeedsFirst(preferencesFor(req));
}
