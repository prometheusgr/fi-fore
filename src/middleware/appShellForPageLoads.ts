import { Request, RequestHandler } from "express";
import { isHtmxRequest, renderAppShell } from "../utils/htmxResponse";
import { PAGE_WRAPPER_OPEN_TAG } from "../views/NavigationView";

/** Page routes return wrapWithNavigation() fragments meant for HTMX swaps */
export function appShellForPageLoads(): RequestHandler {
  return (req, res, next) => {
    res.vary("HX-Request");
    if (!wantsFullPage(req)) return next();

    const send = res.send.bind(res);
    res.send = (body?: unknown) => {
      const type = res.get("Content-Type");
      if (
        typeof body === "string" &&
        (!type || type.includes("text/html")) &&
        isPageFragment(body)
      ) {
        res.type("html");
        return send(renderAppShell(body));
      }
      return send(body);
    };
    next();
  };
}

export function wantsFullPage(req: Request): boolean {
  // htmx swaps a history-restore response into <body> on a cache miss, so it needs the shell too.
  if (req.get("HX-History-Restore-Request") === "true") return true;
  if (isHtmxRequest(req)) return false;
  const dest = req.get("Sec-Fetch-Dest");
  if (dest) return dest === "document";
  // No fetch metadata (insecure origin or non-browser client): only an HTML Accept marks a navigation.
  return (req.get("Accept") ?? "").includes("text/html");
}

function isPageFragment(html: string): boolean {
  return html.includes(PAGE_WRAPPER_OPEN_TAG) && !/^\s*<!doctype/i.test(html);
}
