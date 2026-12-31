import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { CategoryChangeScope } from "../services/ForecastService";
import { parseLabelNames } from "../services/LabelService";
import { renderForecastsView, type ForecastAssign } from "../views/ForecastsView";
import { renderUpdatePlanSection } from "../views/components/UpdatePlanSection";
import { sendHtmlFragment } from "../utils/htmxResponse";
import type { CardDraft, ForecastInput, ForecastItem } from "../models/Forecast";
import { parsePlanGrouping, parsePlanShow, type PlanItemsOutcome } from "../models/PlanItems";
import type { ForecastStartSuggestion } from "../services/forecastStart";
import { getCurrentMonth } from "../utils/dateUtils";
import { success } from "../utils/apiResponse";
import { isValidMonth, parseOptionalPositiveInt, paramString, queryString } from "../utils/validation";
import {
  NotFoundError,
  ValidationError,
} from "../errors/AppError";

const router = Router();

async function findSourceTransaction(req: Request, rawId: unknown) {
  const id = parseOptionalPositiveInt(rawId);
  if (id === null || isNaN(id)) return null;
  return servicesFor(req).get("transactionService").getTransactionById(id);
}

// The Mix's "assign the rest" link opens the add form as a one-time Savings item for the month (#1142).
async function assignFromQuery(req: Request, month: string): Promise<ForecastAssign | undefined> {
  const amount = Number(req.query.assign);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const category = await servicesFor(req).get("budgetRuleService").getSavingsCategoryName();
  return { amount, month, category: category ?? undefined };
}

// Charges became Year › Charges and the plan items page (#2431, #2432); old links keep their month, filters and assign.
router.get("/forecast", (req: Request, res: Response) => {
  const params = new URLSearchParams();
  if (isValidMonth(req.query.month)) params.set("month", req.query.month);
  for (const key of ["category", "accountType", "assign"]) {
    const value = queryString(req.query[key]);
    if (value) params.set(key, value);
  }
  const query = params.toString();
  res.redirect(`/api/forecasts${query ? `?${query}` : ""}`);
});

function queryText(value: unknown): string | undefined {
  return queryString(value)?.trim() || undefined;
}

// What Add or Dismiss in From your history just did, so the page can offer Undo.
function outcomeFromQuery(req: Request): PlanItemsOutcome | undefined {
  const added = (queryString(req.query.added) ?? "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0);
  const key = queryString(req.query.dismissed);
  const dismissed = key ? { key, label: queryString(req.query.dismissedLabel) ?? key } : undefined;
  return added.length > 0 || dismissed ? { added: added.length > 0 ? added : undefined, dismissed } : undefined;
}

// The period month: `month`, or Applies in's old `applies` (#2431's links), else the household's.
function periodMonth(req: Request): string | undefined {
  if (isValidMonth(req.query.month)) return req.query.month;
  return isValidMonth(req.query.applies) ? req.query.applies : undefined;
}

/** Plan items, decisions first (#2462): every line's state in the period month */
router.get("/forecasts", async (req: Request, res: Response) => {
  const data = await servicesFor(req)
    .get("planItemsPageService")
    .getPage({
      month: periodMonth(req),
      grouping: parsePlanGrouping(req.query.group) ?? undefined,
      show: parsePlanShow(req.query.show),
      includeWhatIf: req.query.whatif === "1",
      filters: {
        q: queryText(req.query.q),
        accountType: queryText(req.query.accountType),
        frequency: queryText(req.query.frequency),
        category: queryText(req.query.category),
      },
      outcome: outcomeFromQuery(req),
    });
  res.send(renderForecastsView({ ...data, assign: await assignFromQuery(req, data.month), ...fromMonthQuery(req) }));
});

// Month's Update plan lands here with the line's dialog to open and a way back (#2464).
function fromMonthQuery(req: Request): { backTo?: "month"; openUpdate?: number } {
  const id = parseOptionalPositiveInt(req.query.update);
  return {
    ...(req.query.back === "month" ? { backTo: "month" as const } : {}),
    ...(id !== null && !isNaN(id) ? { openUpdate: id } : {}),
  };
}

// Cash became Month's cash at month end (#2432).
router.get("/forecast/projection", (_req: Request, res: Response) => res.redirect("/api/month"));

/** Get all forecast items (API) */
router.get("/forecast/items", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const items = await service.getAllForecastItems();
  success(res, { items });
});

function startSuggestionPayload({ startMonth, evidence }: ForecastStartSuggestion) {
  return {
    startMonth,
    firstSeen: evidence.at(-1)?.date ?? null,
    evidence: evidence.map(({ id, date, description, amount }) => ({ id, date, description, amount })),
  };
}

/** Suggested start month for a forecast being created, with the past charges it rests on (#533) */
router.get("/forecast/start-suggestion", async (req: Request, res: Response) => {
  const amount = parseFloat(String(req.query.amount ?? ""));
  const category = typeof req.query.category === "string" ? req.query.category : "";
  const frequency = typeof req.query.frequency === "string" ? req.query.frequency : "";
  if (!category || !frequency || isNaN(amount)) {
    throw new ValidationError("Category, amount, and frequency are required");
  }
  const optional = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const transaction = await findSourceTransaction(req, req.query.transaction_id);
  const anchorMonth = isValidMonth(req.query.month)
    ? req.query.month
    : (transaction?.date.slice(0, 7) ?? getCurrentMonth());
  const suggestion = await servicesFor(req)
    .get("matchingService")
    .suggestForecastStart(
      {
        category,
        amount,
        frequency,
        interval_months: parseOptionalPositiveInt(req.query.interval_months),
        notes: optional(req.query.notes),
        account_type:
          optional(req.query.account_type) ?? transaction?.account_type?.toLowerCase(),
        forecast_type: optional(req.query.forecast_type),
      },
      anchorMonth,
    );
  success(res, startSuggestionPayload(suggestion));
});

/** First seen, last charge, recent average and the start evidence for the edit dialog, from one history scan (#1564, #1578) */
router.get("/forecast/items/:id/history", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const service = services.get("forecastService");
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) throw new ValidationError("Invalid plan item ID");
  const item = await service.getForecastItem(id);
  if (!item) throw new NotFoundError("Plan item", id);
  const anchorMonth = isValidMonth(req.query.month) ? req.query.month : getCurrentMonth();
  const suggestion = await services.get("matchingService").suggestForecastStart(item, anchorMonth);
  const history = await service.getChargeHistory(id, suggestion.evidence);
  success(res, { ...history, suggestion: startSuggestionPayload(suggestion) });
});

/** The plan form's Pays card choices; ?item= says which card that item pays now (#2731) */
router.get("/forecast/card-choices", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const id = parseOptionalPositiveInt(req.query.item);
  if (id !== null && isNaN(id)) throw new ValidationError("Invalid item");
  const stored = id === null ? null : await services.get("forecastService").getForecastItem(id);
  if (id !== null && !stored) throw new NotFoundError("Plan item", id);
  success(res, await services.get("cardPaymentPatternService").cardChoices(stored, cardDraftOf(req.query)));
});

// Only the fields the form sent; the rest come from the saved item.
function cardDraftOf(query: Request["query"]): CardDraft {
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const amount = Number.parseFloat(text("amount") ?? "");
  const draft = { category: text("category"), notes: text("notes"), account_type: text("account_type") as ForecastItem["account_type"], amount: Number.isFinite(amount) ? amount : undefined };
  return Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined));
}

/** Get a specific forecast item */
router.get("/forecast/items/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) {
    throw new ValidationError("Invalid plan item ID");
  }

  const item = await service.getForecastItem(id);
  if (!item) {
    throw new NotFoundError("Plan item", id);
  }

  success(res, { item });
});

/** The form sends interval_months as text; blank means none. */
function parseIntervalMonths(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return Number(value);
}

function parseScenarioId(value: unknown): number | undefined {
  const id = parseOptionalPositiveInt(value);
  if (id === null) return undefined;
  if (isNaN(id)) throw new ValidationError("Invalid scenario_id");
  return id;
}

// Missing keeps the stored card, blank clears it (#1908).
function parseCardAccountId(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  const id = parseOptionalPositiveInt(value);
  if (id !== null && isNaN(id)) throw new ValidationError("Invalid card_account_id");
  return id;
}

/** POST and PUT share one reading of the forecast form. */
export function parseForecastBody(req: Pick<Request, "body">): ForecastInput {
  const { category, amount, frequency, notes } = req.body;
  if (!category || amount === undefined || !frequency) {
    throw new ValidationError("Category, amount, and frequency are required");
  }
  const numAmount = parseFloat(amount);
  if (isNaN(numAmount)) {
    throw new ValidationError("Amount must be a valid number");
  }
  return {
    category,
    amount: numAmount,
    frequency,
    notes,
    title: typeof req.body.title === "string" ? req.body.title : undefined,
    target_month: req.body.target_month || undefined,
    scenario_id: parseScenarioId(req.body.scenario_id),
    forecast_type: req.body.forecast_type || undefined,
    account_type: req.body.account_type || undefined,
    end_month: req.body.end_month || undefined,
    interval_months: parseIntervalMonths(req.body.interval_months),
    card_account_id: parseCardAccountId(req.body.card_account_id),
  };
}

// Read before the save, so a bad label writes nothing; absent means the form left them alone (#1141).
function parseForecastLabels(req: Pick<Request, "body">): string[] | undefined {
  return req.body.labels === undefined ? undefined : parseLabelNames(req.body.labels);
}

async function saveForecastLabels(req: Request, id: number, labels: string[] | undefined): Promise<void> {
  if (labels) await servicesFor(req).get("labelService").setForecastLabels(id, labels);
}

/** Create a new forecast item, matched to its source transaction when one is named */
router.post("/forecast/items", async (req: Request, res: Response) => {
  const input = parseForecastBody(req);
  const labels = parseForecastLabels(req);
  const transactionId = parseOptionalPositiveInt(req.body.transaction_id);
  const created = await servicesFor(req)
    .get("createForecastFromTransactionUseCase")
    .execute(input, transactionId !== null && !isNaN(transactionId) ? transactionId : undefined);
  await saveForecastLabels(req, created.item.id, labels);
  success(res, created, 201);
});

/** Update an existing forecast item */
router.put("/forecast/items/:id", async (req: Request, res: Response) => {
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) {
    throw new ValidationError("Invalid plan item ID");
  }
  const input = parseForecastBody(req);
  const labels = parseForecastLabels(req);
  const item = await servicesFor(req).get("forecastService").updateForecastItem(id, input);
  if (!item) {
    throw new NotFoundError("Plan item", id);
  }
  await saveForecastLabels(req, id, labels);
  success(res, { item });
});

/** Change only a forecast's category: scope "series" (default) or one "occurrence" month */
router.patch("/forecast/items/:id/category", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) {
    throw new ValidationError("Invalid plan item ID");
  }
  const { category, scope, month } = req.body;
  if (typeof category !== "string" || category.trim() === "") {
    throw new ValidationError("Category is required");
  }
  const item = await service.changeForecastCategory(
    id,
    category,
    (scope ?? "series") as CategoryChangeScope,
    typeof month === "string" ? month : undefined,
  );
  // A one-month change makes a copy for that month; it is still the same plan, so it keeps the labels.
  if (item && item.id !== id) {
    const labels = servicesFor(req).get("labelService");
    await labels.setForecastLabels(item.id, await labels.getForecastLabels(id));
  }
  success(res, { item });
});

function planItemId(req: Request): number {
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) throw new ValidationError("Invalid plan item ID");
  return id;
}

function bodyAmount(value: unknown): number {
  const amount = typeof value === "number" ? value : parseFloat(String(value));
  if (!Number.isFinite(amount)) throw new ValidationError("Amount must be a valid number");
  return amount;
}

function optionalAmount(value: unknown): number | undefined {
  return value === undefined || value === "" ? undefined : bodyAmount(value);
}

/** Update plan (#2464): the months behind the line's number and the short choice, on top of the shared form */
router.get("/forecast/items/:id/update-plan", async (req: Request, res: Response) => {
  const from = queryString(req.query.from);
  if (from !== undefined && !isValidMonth(from)) throw new ValidationError("Invalid month format. Expected YYYY-MM");
  const data = await servicesFor(req)
    .get("planItemsPageService")
    .updatePlan(planItemId(req), { from, charge: optionalAmount(req.query.charge) });
  sendHtmlFragment(res, renderUpdatePlanSection(data));
});

/** Change from (#2463): a new amount from the month on; earlier months keep the old one */
router.post("/forecast/items/:id/change-from", async (req: Request, res: Response) => {
  const { month, amount } = req.body;
  if (!isValidMonth(month)) throw new ValidationError("Invalid month format. Expected YYYY-MM");
  success(res, await servicesFor(req).get("forecastService").changeAmountFrom(planItemId(req), month, bodyAmount(amount)));
});

/** Undo of Change from, with what the change returned */
router.post("/forecast/items/:id/change-from/undo", async (req: Request, res: Response) => {
  const historyId = parseOptionalPositiveInt(req.body.historyId);
  if (historyId !== null && isNaN(historyId)) throw new ValidationError("Invalid history ID");
  const item = await servicesFor(req)
    .get("forecastService")
    .undoChangeAmountFrom(planItemId(req), { historyId, previousAmount: bodyAmount(req.body.previousAmount) });
  success(res, { item });
});

/** End after (#2463) and its Undo: the line's last month, or null for none */
router.patch("/forecast/items/:id/end-month", async (req: Request, res: Response) => {
  const endMonth = req.body.end_month ?? null;
  if (endMonth !== null && !isValidMonth(endMonth)) throw new ValidationError("Invalid month format. Expected YYYY-MM");
  success(res, await servicesFor(req).get("forecastService").setEndMonth(planItemId(req), endMonth));
});

/** Delete keeps a snapshot, so Undo can put the plan item back (#2462) */
router.delete("/forecast/items/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("planItemsPageService");
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) {
    throw new ValidationError("Invalid plan item ID");
  }

  const deleted = await service.removePlanItem(id);

  if (!deleted) {
    throw new NotFoundError("Plan item", id);
  }

  success(res, { message: "Plan item deleted" });
});

/** Undo of Delete: the plan item back with its id, matches and labels, within the hours its snapshot is kept */
router.post("/forecast/items/:id/restore", async (req: Request, res: Response) => {
  const id = parseInt(paramString(req.params.id));
  if (isNaN(id)) throw new ValidationError("Invalid plan item ID");
  await servicesFor(req).get("planItemsPageService").restorePlanItem(id);
  success(res, { restored: true });
});

/** Get forecast summary statistics */
router.get("/forecast/summary", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const summary = await service.getSummary();
  success(res, { summary });
});

/** Link a forecast item to a scenario */
router.post(
  "/forecast/items/:id/link-scenario",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const forecastId = parseInt(paramString(req.params.id));
    const { scenario_id } = req.body;

    if (isNaN(forecastId)) {
      throw new ValidationError("Invalid plan item ID");
    }

    if (!scenario_id || isNaN(parseInt(scenario_id))) {
      throw new ValidationError("Valid scenario_id is required");
    }

    const item = await service.linkForecastToScenario(
      forecastId,
      parseInt(scenario_id)
    );

    if (!item) {
      throw new NotFoundError("Plan item", forecastId);
    }

    success(res, { item });
  }
);

/** Unlink a forecast item from its scenario */
router.post(
  "/forecast/items/:id/unlink-scenario",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const forecastId = parseInt(paramString(req.params.id));

    if (isNaN(forecastId)) {
      throw new ValidationError("Invalid plan item ID");
    }

    const item = await service.unlinkForecastFromScenario(forecastId);

    if (!item) {
      throw new NotFoundError("Plan item", forecastId);
    }

    success(res, { item });
  }
);

/** Get forecast items by scenario */
router.get(
  "/forecast/by-scenario/:scenarioId",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const scenarioId = parseInt(paramString(req.params.scenarioId));

    if (isNaN(scenarioId)) {
      throw new ValidationError("Invalid scenario ID");
    }

    const items = await service.getForecastsByScenario(scenarioId);
    success(res, { items });
  }
);

/** Get forecast items not linked to any scenario */
router.get("/forecast/unlinked", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const items = await service.getUnlinkedForecasts();
  success(res, { items });
});

/** Delay a forecast from one month to another */
router.post(
  "/forecast/items/:id/delay",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const forecastId = parseInt(paramString(req.params.id));
    const { fromMonth, toMonth, reason, occurrenceMonth } = req.body;

    if (isNaN(forecastId)) {
      throw new ValidationError("Invalid plan item ID");
    }

    if (!fromMonth || !toMonth) {
      throw new ValidationError("fromMonth and toMonth are required");
    }

    // Validate month format (YYYY-MM)
    const monthPattern = /^\d{4}-\d{2}$/;
    if (!monthPattern.test(fromMonth) || !monthPattern.test(toMonth)) {
      throw new ValidationError("Months must be in YYYY-MM format");
    }

    const result = await service.delayForecast(
      forecastId,
      fromMonth,
      toMonth,
      reason,
      optionalOccurrenceMonth(occurrenceMonth),
    );

    success(res, {
      delay: result.delay,
      forecast: result.forecast,
    });
  }
);

/** Get delays from a specific month */
router.get(
  "/forecast/delays/from/:month",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const month = paramString(req.params.month);

    // Validate month format
    const monthPattern = /^\d{4}-\d{2}$/;
    if (!monthPattern.test(month)) {
      throw new ValidationError("Month must be in YYYY-MM format");
    }

    const delays = await service.getDelaysFromMonth(month);
    success(res, { delays });
  }
);

/** Get delays to a specific month */
router.get(
  "/forecast/delays/to/:month",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const month = paramString(req.params.month);

    // Validate month format
    const monthPattern = /^\d{4}-\d{2}$/;
    if (!monthPattern.test(month)) {
      throw new ValidationError("Month must be in YYYY-MM format");
    }

    const delays = await service.getDelaysToMonth(month);
    success(res, { delays });
  }
);

/** Cancel a delay */
router.delete("/forecast/delays/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("forecastService");
  const delayId = parseInt(paramString(req.params.id));

  if (isNaN(delayId)) {
    throw new ValidationError("Invalid delay ID");
  }

  const deleted = await service.cancelDelay(delayId);

  if (!deleted) {
    throw new NotFoundError("Delay", delayId);
  }

  success(res, { message: "Delay cancelled" });
});

/** Cancel a forecast for a specific month or permanently */
router.post(
  "/forecast/items/:id/cancel",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const forecastId = parseInt(paramString(req.params.id));
    const { month, isPermanent, reason, occurrenceMonth } = req.body;

    if (isNaN(forecastId)) {
      throw new ValidationError("Invalid plan item ID");
    }

    if (!month) {
      throw new ValidationError("month is required");
    }

    if (typeof isPermanent !== "boolean") {
      throw new ValidationError("isPermanent must be a boolean");
    }

    const cancellation = await service.cancelForecast(
      forecastId,
      month,
      isPermanent,
      reason,
      optionalOccurrenceMonth(occurrenceMonth),
    );

    success(res, {
      message: `Plan item cancelled ${isPermanent ? "permanently" : "for this month"}`,
      cancellation,
    });
  }
);

/** Get cancellations for a specific month */
router.get(
  "/forecast/cancellations/:month",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const month = paramString(req.params.month);

    // Basic validation for month format
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new ValidationError("Invalid month format. Expected YYYY-MM");
    }

    const cancellations = await service.getCancellationsForMonth(month);
    success(res, { cancellations });
  }
);

/** Remove a cancellation (allows forecast to appear again) */
router.delete(
  "/forecast/cancellations/:id",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("forecastService");
    const cancellationId = parseInt(paramString(req.params.id));

    if (isNaN(cancellationId)) {
      throw new ValidationError("Invalid cancellation ID");
    }

    const deleted = await service.removeCancellation(cancellationId);

    if (!deleted) {
      throw new NotFoundError("Cancellation", cancellationId);
    }

    success(res, { message: "Cancellation removed" });
  }
);

// Absent means the month's own occurrence; a delayed-in row names the month it was due (#1006).
function optionalOccurrenceMonth(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) {
    throw new ValidationError("occurrenceMonth must be in YYYY-MM format");
  }
  return value;
}

export default router;
