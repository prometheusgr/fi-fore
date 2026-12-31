import { Request, RequestHandler } from "express";

const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1"];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const TRUSTED_FETCH_SITES = new Set(["same-origin", "none"]);

// Desktop has no auth: refuse rebound Hosts (reads) and cross-site writes (CSRF) from the user's own browser.
export function localOriginGuard(): RequestHandler {
  return (req, res, next) => {
    const ownHosts = LOCAL_HOSTNAMES.map((name) => `${name}:${req.socket.localPort}`);
    if (!ownHosts.includes(req.get("Host") ?? "")) {
      res.status(403).type("text").send("Forbidden: unexpected Host");
      return;
    }
    if (!SAFE_METHODS.has(req.method) && !isOwnOriginWrite(req, ownHosts)) {
      res.status(403).type("text").send("Forbidden: cross-site request");
      return;
    }
    next();
  };
}

function isOwnOriginWrite(req: Request, ownHosts: string[]): boolean {
  const fetchSite = req.get("Sec-Fetch-Site");
  if (fetchSite && !TRUSTED_FETCH_SITES.has(fetchSite)) return false;
  const origin = req.get("Origin");
  if (origin === undefined) return true;
  return ownHosts.some((host) => origin === `http://${host}`);
}
