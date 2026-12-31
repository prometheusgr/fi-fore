import { Request, Response, Router } from "express";
import { APP_STYLESHEET_PATH, renderAppStylesheet } from "../views/NavigationView";

// no-cache revalidates against Express's content ETag, so a new app version's CSS replaces a cached copy.
const CACHE_CONTROL = "no-cache";

export function createAppStylesheetRouter(): Router {
  const router = Router();
  let css: string | undefined;

  router.get(APP_STYLESHEET_PATH, (_req: Request, res: Response) => {
    css ??= renderAppStylesheet();
    res.type("css").set("Cache-Control", CACHE_CONTROL).send(css);
  });

  return router;
}
