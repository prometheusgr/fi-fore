import { Request } from "express";
import { servicesFor } from "./requestServices";

/** The request's household day as YYYY-MM-DD, in its stored zone or the process zone when unset (#1343) */
export function householdToday(req: Pick<Request, "services">): Promise<string> {
  return servicesFor(req).get("householdClockService").today();
}

/** The request's household month as YYYY-MM */
export function householdMonth(req: Pick<Request, "services">): Promise<string> {
  return servicesFor(req).get("householdClockService").currentMonth();
}
