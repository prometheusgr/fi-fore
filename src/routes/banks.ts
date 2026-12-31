import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { AccountType } from "../models/Account";
import { paramString } from "../utils/validation";
import {
  generateBankSetupContent,
  BankSetupData,
  BankSetupNotice,
} from "../views/BankSetupView";

const router = Router();

// Takes req so it resolves from the caller's container; the singleton would read the desktop DB in server mode.
async function getBankSetupData(req: Request): Promise<BankSetupData> {
  const bankService = servicesFor(req).get("bankService");
  const accountService = servicesFor(req).get("accountService");
  const [banks, accounts] = await Promise.all([
    bankService.getAllBanks(),
    accountService.getAllAccounts(),
  ]);
  return { banks, accounts };
}

/** Create a bank */
router.post("/banks", async (req: Request, res: Response) => {
  try {
    const bankService = servicesFor(req).get("bankService");
    const { name, url } = req.body;

    if (!name?.trim()) {
      return res.status(400).send("<div class='error'>Bank name is required.</div>");
    }

    await bankService.createBank(name.trim(), url?.trim() || null);
    const data = await getBankSetupData(req);
    res.send(generateBankSetupContent(data));
  } catch (err) {
    console.error("Create bank error:", err);
    res.status(500).send("<div class='error'>Failed to create bank.</div>");
  }
});

/** List all banks as JSON */
router.get("/banks/list", async (req: Request, res: Response) => {
  try {
    const bankService = servicesFor(req).get("bankService");
    const banks = await bankService.getAllBanks();
    res.json(banks);
  } catch (err) {
    console.error("List banks error:", err);
    res.status(500).json([]);
  }
});

/** Update a bank (name and/or url) */
router.put("/banks/:id", async (req: Request, res: Response) => {
  try {
    const bankService = servicesFor(req).get("bankService");
    const id = parseInt(paramString(req.params.id), 10);
    const { name, url } = req.body;

    if (!name?.trim()) {
      return res.status(400).send("<div class='error'>Bank name is required.</div>");
    }

    await bankService.updateBank(id, { name: name.trim(), url: url?.trim() || null });
    const data = await getBankSetupData(req);
    res.send(generateBankSetupContent(data));
  } catch (err) {
    console.error("Update bank error:", err);
    res.status(500).send("<div class='error'>Failed to update bank.</div>");
  }
});

/** Delete a bank (unlinks all accounts first) */
router.delete("/banks/:id", async (req: Request, res: Response) => {
  try {
    const bankService = servicesFor(req).get("bankService");
    const id = parseInt(paramString(req.params.id), 10);

    await bankService.deleteBank(id);
    const data = await getBankSetupData(req);
    res.send(generateBankSetupContent(data));
  } catch (err) {
    console.error("Delete bank error:", err);
    res.status(500).send("<div class='error'>Failed to delete bank.</div>");
  }
});

/** Create a cash account named for the bank and link it, so the bank browser has somewhere to import to */
router.post("/banks/:id/create-account", async (req: Request, res: Response) => {
  try {
    const bankService = servicesFor(req).get("bankService");
    const bankId = parseInt(paramString(req.params.id), 10);
    const bank = (await bankService.getAllBanks()).find((b) => b.id === bankId);
    if (!bank) return res.status(404).send("<div class='error'>Bank not found.</div>");
    if (!bank.url) return res.status(400).send("<div class='error'>Add a login URL to this bank first.</div>");

    const created = await servicesFor(req)
      .get("accountService")
      .createAccountWithBank(bank.name, AccountType.CASH, { id: bankId });
    const notice: BankSetupNotice = created.success
      ? { kind: "created", accountName: bank.name, bankId }
      : { kind: "error", message: `Couldn't create account "${bank.name}": ${created.message}. Link that account below instead.` };
    res.send(generateBankSetupContent({ ...(await getBankSetupData(req)), notice }));
  } catch (err) {
    console.error("Create account for bank error:", err);
    res.status(500).send("<div class='error'>Failed to create account.</div>");
  }
});

/** Link an account to a bank */
router.post("/banks/link-account/:accountId", async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(paramString(req.params.accountId), 10);
    const bankId = req.body.bankId ? parseInt(req.body.bankId, 10) : null;

    await servicesFor(req).get("accountService").setAccountBank(accountId, bankId);
    const data = await getBankSetupData(req);
    res.send(generateBankSetupContent(data));
  } catch (err) {
    console.error("Link account error:", err);
    res.status(500).send("<div class='error'>Failed to link account to bank.</div>");
  }
});

/** Unlink an account from its bank */
router.post("/banks/unlink-account/:accountId", async (req: Request, res: Response) => {
  try {
    const accountId = parseInt(paramString(req.params.accountId), 10);

    await servicesFor(req).get("accountService").setAccountBank(accountId, null);
    const data = await getBankSetupData(req);
    res.send(generateBankSetupContent(data));
  } catch (err) {
    console.error("Unlink account error:", err);
    res.status(500).send("<div class='error'>Failed to unlink account.</div>");
  }
});

export default router;
