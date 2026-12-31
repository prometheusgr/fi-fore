import { Request, RequestHandler, Response } from "express";
import { ServiceContainer } from "../core/ServiceContainer";
import { databaseFor } from "../core/requestServices";
import { withSampleBanner } from "../views/components/SampleBanner";
import { DESKTOP_HOUSEHOLD_KEY, SampleHouseholdSwitch } from "../services/SampleHouseholdSwitch";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** True while this request reads and writes the household's sample. */
      isSampleHousehold?: boolean;
    }
  }
}

export function sampleHouseholdKey(req: Pick<Request, "householdId">): string {
  return req.householdId ?? DESKTOP_HOUSEHOLD_KEY;
}

function bannerEveryPage(res: Response): void {
  const send = res.send.bind(res);
  res.send = (body?: unknown) => {
    const isHtml = typeof body === "string" && !(res.get("Content-Type") ?? "").includes("json");
    return send(isHtml ? withSampleBanner(body) : body);
  };
}

/** Point the request at the household's sample database while the sample is open */
export function createSampleHouseholdMiddleware(samples: SampleHouseholdSwitch): RequestHandler {
  return (req, res, next) => {
    if (!samples.isOpen(sampleHouseholdKey(req))) return next();
    try {
      const sample = samples.sampleDatabaseFor(databaseFor(req));
      req.dbManager = sample;
      req.services = ServiceContainer.forDatabase(sample);
      req.isSampleHousehold = true;
      bannerEveryPage(res);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** The household's own context, then its sample; runs once even where a path is mounted under two groups */
export function withSampleHousehold(own: RequestHandler, samples: SampleHouseholdSwitch): RequestHandler {
  const sample = createSampleHouseholdMiddleware(samples);
  return (req, res, next) => {
    if (req.isSampleHousehold) return next();
    own(req, res, (err?: unknown) => (err ? next(err) : sample(req, res, next)));
  };
}
