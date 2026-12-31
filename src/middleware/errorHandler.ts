import { Request, Response, NextFunction } from "express";
import { AppError, userFacingMessage } from "../errors/AppError";
import { error } from "../utils/apiResponse";
import { isHtmxRequest } from "../utils/htmxResponse";
import { wrapWithNavigation } from "../views/BaseView";
import { renderRequestErrorAlert } from "../views/components/RequestErrorAlert";
import { wantsFullPage } from "./appShellForPageLoads";

const ERROR_PAGE_TITLE = "Something went wrong";

type ErrorResponseKind = "json" | "fragment" | "page";

/** One error handler for every route: JSON for API calls, an alert fragment for htmx, an error page for navigations */
export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction): void {
  console.error(`[${req.method}] ${req.path}:`, err);

  if (res.headersSent) return next(err);

  const kind = responseKindFor(req);
  if (kind === "json") return error(res, err);

  const alert = renderRequestErrorAlert(userFacingMessage(err));
  const html = kind === "page" ? wrapWithNavigation(ERROR_PAGE_TITLE, alert) : alert;
  res.status(statusFor(err)).type("html").send(html);
}

function responseKindFor(req: Request): ErrorResponseKind {
  if ((req.method === "GET" || req.method === "HEAD") && wantsFullPage(req)) return "page";
  if (isHtmxRequest(req)) return "fragment";
  return "json";
}

function statusFor(err: Error): number {
  return err instanceof AppError ? err.statusCode : 500;
}
