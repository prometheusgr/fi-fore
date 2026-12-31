import { Router, Request, Response } from "express";

const router = Router();

// The threshold moved onto Budget Rules (#2323); the old URL keeps resolving.
router.get("/surprise-settings", (_req: Request, res: Response) => {
  res.redirect(302, "/budget-rules/config");
});

export default router;
