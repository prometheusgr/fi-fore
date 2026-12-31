import express from "express";
import { servicesFor } from "../core/requestServices";
import { SuggestedPair } from "../services/ReconciliationService";
import { getCurrentMonth } from "../utils/dateUtils";
import { parseAccountTypes } from "../utils/queryUtils";
import { success, error } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import { plural } from "../views/BaseView";
import { isValidMonth } from "../utils/validation";
import { ForecastOccurrence, planItemLabel } from "../models/Forecast";
import { getConfidenceStars } from "../views/helpers/MatchHelpers";

const router = express.Router();

for (const name of ["month", "startMonth", "endMonth"]) {
  router.param(name, (_req, res, next, value) => {
    if (isValidMonth(value)) return next();
    error(res, new ValidationError(`Invalid ${name} (expected YYYY-MM)`));
  });
}

// Find Match dialog candidates, ranked against the source item in sourceMonth; must come before /:month.
router.get("/:month/available-matches", async (req, res) => {
  const useCase = servicesFor(req).get(
    "getMonthlyReconciliationUseCase",
  );
  const { month } = req.params;
  const { type, itemId } = req.query;

  if (!type || !itemId) {
    throw new ValidationError(
      "type and itemId are required query parameters",
    );
  }
  if (type !== "forecast" && type !== "transaction") {
    throw new ValidationError(
      "Invalid type. Must be 'forecast' or 'transaction'",
    );
  }
  const sourceMonth = typeof req.query.sourceMonth === "string" ? req.query.sourceMonth : month;
  if (!isValidMonth(sourceMonth)) {
    throw new ValidationError("Invalid sourceMonth (expected YYYY-MM)");
  }

  const browsed = await useCase.execute(month);
  const source = sourceMonth === month ? browsed : await useCase.execute(sourceMonth);
  const ranked = await servicesFor(req)
    .get("matchingService")
    .rankAvailableMatches(browsed, source, type, Number(itemId));
  const items = ranked.map((item) => ({ ...item, stars: getConfidenceStars(item.confidence) }));

  success(res, { items });
});

/** GET /api/reconciliation/data/:month */
router.get("/:month", async (req, res) => {
  const useCase = servicesFor(req).get(
    "getMonthlyReconciliationUseCase",
  );
  const { month } = req.params;
  const reconciliation = await useCase.execute(month);
  success(res, reconciliation);
});

/** GET /api/reconciliation/data/:month/suggestions */
router.get("/:month/suggestions", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { month } = req.params;

  // Parse account types from query string
  const accountTypes = parseAccountTypes(req.query.accountTypes);

  const suggestions = await reconciliationService.generateMatchSuggestions(
    month,
    accountTypes as string[],
  );
  success(res, suggestions);
});

/** POST /api/reconciliation/data/match */
router.post("/match", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const {
    forecastItemId,
    transactionId,
    notes,
    updateForecastMonth,
    forecastMonth,
    updateAccountType,
    occurrenceMonth,
    replaceExisting,
  } = req.body;

  if (!forecastItemId || !transactionId) {
    throw new ValidationError(
      "forecastItemId and transactionId are required",
    );
  }
  if (updateForecastMonth && !isValidMonth(forecastMonth)) {
    throw new ValidationError("forecastMonth (YYYY-MM) is required to move a forecast");
  }

  if (occurrenceMonth != null && !isValidMonth(occurrenceMonth)) {
    throw new ValidationError("occurrenceMonth must be YYYY-MM");
  }

  const result = await reconciliationService.createMatch(
    forecastItemId,
    transactionId,
    notes,
    updateForecastMonth,
    forecastMonth,
    updateAccountType,
    occurrenceMonth ?? undefined,
    replaceExisting === true,
  );
  const movedLabel = result.movedFrom ? planItemLabel(result.movedFrom) : null;

  success(res, {
    message: movedLabel
      ? `Moved from ${movedLabel}`
      : "Match created successfully",
    movedFrom: result.movedFrom,
  });
});

/** Whether a forecast and a transaction share month and account type */
router.post("/check-alignment", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { forecastItemId, transactionId, occurrenceMonth, forecastMonth } = req.body;

  if (!forecastItemId || !transactionId) {
    throw new ValidationError(
      "forecastItemId and transactionId are required",
    );
  }
  for (const [name, value] of Object.entries({ occurrenceMonth, forecastMonth })) {
    if (value != null && !isValidMonth(value)) throw new ValidationError(`${name} must be YYYY-MM`);
  }

  const [monthAlignment, accountTypeAlignment, existingLinks] = await Promise.all([
    reconciliationService.checkMonthAlignment(forecastItemId, transactionId),
    reconciliationService.checkAccountTypeAlignment(
      forecastItemId,
      transactionId,
    ),
    reconciliationService.existingOccurrenceLinks(forecastItemId, transactionId, occurrenceMonth ?? undefined, forecastMonth ?? undefined),
  ]);

  // Flatten the response structure for easier client-side access
  success(res, {
    ...monthAlignment,
    accountTypeAlignment,
    existingLinks,
  });
});

/** DELETE /api/reconciliation/data/match/:id */
router.delete("/match/:id", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const matchId = parseInt(req.params.id);

  if (isNaN(matchId)) {
    throw new ValidationError("Invalid match ID");
  }

  await reconciliationService.removeMatch(matchId);

  success(res, { message: "Match removed successfully" });
});

/** GET /api/reconciliation/data/accuracy/:startMonth/:endMonth */
router.get("/accuracy/:startMonth/:endMonth", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { startMonth, endMonth } = req.params;
  const accuracy = await reconciliationService.calculateAccuracy(
    startMonth,
    endMonth,
  );
  success(res, accuracy);
});

/** GET /api/reconciliation/data */
router.get("/", async (req, res) => {
  const useCase = servicesFor(req).get(
    "getMonthlyReconciliationUseCase",
  );
  const currentMonth = getCurrentMonth();
  const reconciliation = await useCase.execute(currentMonth);
  success(res, reconciliation);
});

/** GET /api/reconciliation/data/:month/category-notes */
router.get("/:month/category-notes", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { month } = req.params;
  const notes = await reconciliationService.getCategoryNotesByMonth(month);
  success(res, notes);
});

/** Create or update a category note */
router.put("/:month/category-notes", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { month } = req.params;
  const { category, notes } = req.body;

  if (!category) {
    throw new ValidationError("category is required");
  }

  if (notes === undefined || notes === null) {
    throw new ValidationError("notes is required");
  }

  const result = await reconciliationService.upsertCategoryNote(
    month,
    category,
    notes,
  );

  success(res, { note: result });
});

/** Delete a category note */
router.delete("/:month/category-notes/:category", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { month, category } = req.params;

  await reconciliationService.deleteCategoryNote(month, category);

  success(res, { message: "Category note deleted successfully" });
});

function isOccurrenceList(value: unknown): value is Array<{ forecast_id: number; occurrence_month: string }> {
  return (
    Array.isArray(value) &&
    value.every(
      (o) => o && Number.isInteger(o.forecast_id) && isValidMonth(o.occurrence_month),
    )
  );
}

// forecast_ids name the month's own occurrences; forecast_occurrences can name one delayed in (#1004).
function parseReviewBody(body: {
  forecast_ids?: unknown;
  forecast_occurrences?: unknown;
  transaction_ids?: unknown;
  month?: unknown;
}): { forecastOccurrences: ForecastOccurrence[]; transactionIds: number[]; month: string } {
  const { forecast_ids = [], forecast_occurrences = [], transaction_ids = [], month } = body;

  const isIdList = (ids: unknown): ids is number[] =>
    Array.isArray(ids) && ids.every((id) => Number.isInteger(id));
  if (!isIdList(forecast_ids) || !isIdList(transaction_ids)) {
    throw new ValidationError(
      "forecast_ids and transaction_ids must be arrays of integer ids",
    );
  }
  if (!isOccurrenceList(forecast_occurrences)) {
    throw new ValidationError(
      "forecast_occurrences must be a list of { forecast_id, occurrence_month (YYYY-MM) }",
    );
  }

  const hasForecasts = forecast_ids.length > 0 || forecast_occurrences.length > 0;
  if (!hasForecasts && transaction_ids.length === 0) {
    throw new ValidationError(
      "At least one forecast or transaction ID must be provided",
    );
  }

  // A recurring forecast is reviewed one month at a time.
  if (hasForecasts && !isValidMonth(month)) {
    throw new ValidationError("month (YYYY-MM) is required to review forecasts");
  }

  return {
    forecastOccurrences: [
      ...forecast_ids.map((forecastId) => ({ forecastId, occurrenceMonth: month as string })),
      ...forecast_occurrences.map((o) => ({
        forecastId: o.forecast_id,
        occurrenceMonth: o.occurrence_month,
      })),
    ],
    transactionIds: transaction_ids,
    month: month as string,
  };
}

/** POST /api/reconciliation/data/bulk-mark-reviewed */
router.post("/bulk-mark-reviewed", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { forecastOccurrences, transactionIds, month } = parseReviewBody(req.body);

  const result = await reconciliationService.bulkMarkAsReviewed(
    forecastOccurrences,
    transactionIds,
    month,
  );

  const forecastsUpdated = result.changedForecastOccurrences.length;
  const transactionsUpdated = result.changedTransactionIds.length;
  success(res, {
    message: `Marked ${plural(forecastsUpdated + transactionsUpdated, "item", "items")} as reviewed`,
    forecasts_updated: forecastsUpdated,
    transactions_updated: transactionsUpdated,
    changed_forecast_occurrences: result.changedForecastOccurrences.map((o) => ({
      forecast_id: o.forecastId,
      occurrence_month: o.occurrenceMonth,
    })),
    changed_transaction_ids: result.changedTransactionIds,
  });
});

/** POST /api/reconciliation/data/bulk-unmark-reviewed */
router.post("/bulk-unmark-reviewed", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const { forecastOccurrences, transactionIds, month } = parseReviewBody(req.body);

  const changed = await reconciliationService.bulkUnmarkReviewed(
    forecastOccurrences,
    transactionIds,
    month,
  );

  success(res, {
    message: `Returned ${plural(changed, "item", "items")} to Needs Review`,
  });
});

// Far above the rows one month's Needs Review shows, well under SQLite's 32766 bound-variable limit.
const MAX_BULK_IDS = 1000;

function parseSuggestedPairs(value: unknown): SuggestedPair[] {
  const isPair = (p: { forecast_id?: unknown; occurrence_month?: unknown; transaction_id?: unknown }) =>
    p && Number.isInteger(p.forecast_id) && Number.isInteger(p.transaction_id) && isValidMonth(p.occurrence_month);
  if (!Array.isArray(value) || value.length > MAX_BULK_IDS || !value.every(isPair)) {
    throw new ValidationError(
      `suggestions must be at most ${MAX_BULK_IDS} of { forecast_id, occurrence_month (YYYY-MM), transaction_id }`,
    );
  }
  return value.map((p) => ({
    forecastId: p.forecast_id,
    occurrenceMonth: p.occurrence_month,
    transactionId: p.transaction_id,
  }));
}

/** POST /api/reconciliation/data/:month/accept-suggestions (#506) */
router.post("/:month/accept-suggestions", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const shown = parseSuggestedPairs(req.body?.suggestions);
  const matchIds = await reconciliationService.acceptSuggestedMatches(
    req.params.month,
    parseAccountTypes(req.query.accountTypes) as string[],
    shown,
  );

  success(res, {
    message: `Linked ${plural(matchIds.length, "suggested match", "suggested matches")}`,
    accepted: matchIds.length,
    match_ids: matchIds,
  });
});

/** POST /api/reconciliation/data/undo-accept-suggestions (#506) */
router.post("/undo-accept-suggestions", async (req, res) => {
  const reconciliationService = servicesFor(req).get(
    "reconciliationService",
  );
  const matchIds: unknown = req.body?.match_ids;
  if (
    !Array.isArray(matchIds) ||
    matchIds.length === 0 ||
    matchIds.length > MAX_BULK_IDS ||
    !matchIds.every((id) => Number.isInteger(id))
  ) {
    throw new ValidationError(`match_ids must be 1 to ${MAX_BULK_IDS} integer ids`);
  }

  const removed = await reconciliationService.undoAcceptedSuggestions(matchIds);

  success(res, {
    message: `Unlinked ${plural(removed, "match", "matches")}`,
    removed,
  });
});

export default router;
