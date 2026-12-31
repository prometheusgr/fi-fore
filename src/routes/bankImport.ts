import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { AccountType } from "../models/Account";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { BankImportRouteFactory } from "../adapters/BankImportRouteFactory";
import {
  generateBankSetupView,
  generateBankSetupContent,
  BankSetupData,
} from "../views/BankSetupView";

const router = Router();

BankImportRouteFactory.attachRoutes(router);

/** Bank Setup page — configure banks and link accounts */
router.get("/bank-setup", async (req: Request, res: Response) => {
  const [accounts, banks] = await Promise.all([
    servicesFor(req).get("accountService").getAllAccounts(),
    servicesFor(req).get("bankService").getAllBanks(),
  ]);
  res.send(generateBankSetupView({ banks, accounts }));
});

/** Bank Setup: List banks or accounts */
router.get("/bank-setup/:resource", async (req: Request, res: Response) => {
  const resource = String(req.params.resource);

  let data: BankSetupData | null = null;
  if (resource === "banks") {
    data = { banks: await servicesFor(req).get("bankService").getAllBanks(), accounts: [] };
  } else if (resource === "accounts") {
    data = { accounts: await servicesFor(req).get("accountService").getAllAccounts(), banks: [] };
  }
  if (!data) throw new NotFoundError("Bank setup resource", resource);

  res.send(generateBankSetupContent(data));
});

/** Create a new bank */
router.post("/bank-setup/create-bank", async (req: Request, res: Response) => {
  const { name, url } = req.body;
  if (!name || !url) throw new ValidationError("Bank name and URL are required.");

  res.json(await servicesFor(req).get("bankService").createBank(name, url));
});

/** Create a new account */
router.post("/bank-setup/create-account", async (req: Request, res: Response) => {
  const { name } = req.body;
  if (!name) throw new ValidationError("Account name is required.");

  const result = await servicesFor(req).get("accountService").createAccount(name, AccountType.CASH);
  if (!result.success) throw new ValidationError(result.message);

  res.json({ id: result.accountId, name, accountType: AccountType.CASH });
});

export default router;
