import { Router, Request, Response } from "express";
import { queryInt, queryOptionalInt, queryString } from "../utils/validation";
import { servicesFor } from "../core/requestServices";
import { success } from "../utils/apiResponse";
import { ACCOUNTS_PATH } from "../models/AccountsPage";
import { accountPageUrl } from "../models/AccountPage";

const router = Router();

// Credit View is each card's own page now (#2471): its old addresses land on the card asked for, else the first card.
async function sendToCardPage(req: Request, res: Response): Promise<void> {
  const card = await servicesFor(req).get("creditSpendingService").cardPageFor(queryOptionalInt(req.query.card));
  res.redirect(card === null ? ACCOUNTS_PATH : accountPageUrl(card));
}

router.get("/credit-spending", sendToCardPage);
router.get("/accounts/credit", sendToCardPage);

/** GET /credit-spending/summary */
router.get("/credit-spending/summary", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("creditSpendingService");
  const monthsBack = queryInt(req.query.monthsBack, 3);

  const spendingSummary = await service.getSpendingSummary(monthsBack);
  success(res, { spendingSummary });
});

/** GET /credit-spending/category-breakdown */
router.get(
  "/credit-spending/category-breakdown",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get(
      "creditSpendingService"
    );
    const month = queryString(req.query.month);
    const accountId = queryOptionalInt(req.query.card);

    const categoryBreakdown = await service.getCategoryBreakdown(
      month,
      accountId
    );
    success(res, { categoryBreakdown });
  }
);

/** GET /credit-spending/payment-forecast */
router.get(
  "/credit-spending/payment-forecast",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get(
      "creditSpendingService"
    );
    const monthsAhead = queryInt(req.query.monthsAhead, 3);

    const cashPaymentForecast = await service.getCashPaymentForecast(
      monthsAhead
    );
    success(res, { cashPaymentForecast });
  }
);

export default router;
