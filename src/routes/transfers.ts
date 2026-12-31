import express from "express";
import { servicesFor } from "../core/requestServices";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";

const router = express.Router();

function requireId(value: unknown, name: string): number {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    throw new ValidationError(`${name} must be a positive integer id`);
  }
  return value as number;
}

/** GET /api/transfers/accounts */
router.get("/accounts", async (req, res) => {
  const accountService = servicesFor(req).get("accountService");
  const accounts = await accountService.getAllAccounts();
  success(res, { accounts: accounts.map(({ id, name }) => ({ id, name })) });
});

/** POST /api/transfers/mark */
router.post("/mark", async (req, res) => {
  const transferService = servicesFor(req).get("transferService");
  const transactionId = requireId(req.body?.transaction_id, "transaction_id");
  const otherAccountId = requireId(req.body?.other_account_id, "other_account_id");
  const transferId = await transferService.markAsTransfer(transactionId, otherAccountId);
  success(res, { message: "Marked as a transfer", transfer_id: transferId });
});

/** POST /api/transfers/pair */
router.post("/pair", async (req, res) => {
  const transferService = servicesFor(req).get("transferService");
  const first = requireId(req.body?.first_transaction_id, "first_transaction_id");
  const second = requireId(req.body?.second_transaction_id, "second_transaction_id");
  const transferId = await transferService.pair(first, second);
  success(res, { message: "Paired as a transfer", transfer_id: transferId });
});

/** POST /api/transfers/dismiss */
router.post("/dismiss", async (req, res) => {
  const transferService = servicesFor(req).get("transferService");
  const first = requireId(req.body?.first_transaction_id, "first_transaction_id");
  const second = requireId(req.body?.second_transaction_id, "second_transaction_id");
  await transferService.dismiss(first, second);
  success(res, { message: "Marked as not a transfer" });
});

/** POST /api/transfers/pair-all */
router.post("/pair-all", async (req, res) => {
  const transferService = servicesFor(req).get("transferService");
  const paired = await transferService.pairAllUnambiguous();
  success(res, { message: `Paired ${paired} transfers`, paired });
});

/** POST /api/transfers/unmark */
router.post("/unmark", async (req, res) => {
  const transferService = servicesFor(req).get("transferService");
  await transferService.unpair(requireId(req.body?.transaction_id, "transaction_id"));
  success(res, { message: "Transfer undone" });
});

export default router;
