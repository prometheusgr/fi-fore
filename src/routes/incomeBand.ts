import { Request } from "express";
import { servicesFor } from "../core/requestServices";
import { UserPreferenceService } from "../services/UserPreferenceService";
import { bandBenchmark, BandBenchmark, IncomeBandId, loadIncomeBand, saveIncomeBand } from "../services/incomeBand";
import { monthMixUrl } from "../views/components/MonthLensBar";
import { isValidMonth } from "../utils/validation";

function preferencesFor(req: Request): UserPreferenceService {
  return servicesFor(req).get("userPreferenceService");
}

export async function benchmarkFor(req: Request): Promise<BandBenchmark | null> {
  return bandBenchmark(await loadIncomeBand(preferencesFor(req)));
}

// Only a Mix URL built here, never one taken from the request, so the reload cannot leave the app.
export function mixUrlFor(body: Record<string, unknown>): string | null {
  return isValidMonth(body.month) ? monthMixUrl(body.month) : null;
}

export function saveIncomeBandFor(req: Request, band: IncomeBandId | null): Promise<void> {
  return saveIncomeBand(preferencesFor(req), band);
}
