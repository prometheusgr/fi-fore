import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { StatementBalanceInput } from "../models/StatementBalance";
import { paramString } from "../utils/validation";

const router = Router();

/** Get all statement balances */
router.get("/statement-balances", async (req: Request, res: Response) => {
  try {
    const service = servicesFor(req).get('statementBalanceService');
    const statementBalances = await service.getAllStatementBalances();
    res.json({ success: true, statementBalances });
  } catch (error) {
    console.error("Error fetching statement balances:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to fetch statement balances" });
  }
});

/** Get statement balances for a specific account */
router.get(
  "/statement-balances/account/:accountId",
  async (req: Request, res: Response) => {
    try {
      const service = servicesFor(req).get('statementBalanceService');
      const accountId = parseInt(paramString(req.params.accountId));
      if (isNaN(accountId)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid account ID" });
      }

      const statementBalances = await service.getStatementBalancesByAccount(
        accountId
      );
      res.json({ success: true, statementBalances });
    } catch (error) {
      console.error("Error fetching statement balances:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch statement balances",
      });
    }
  }
);

/** Get a single statement balance by ID */
router.get("/statement-balances/:id", async (req: Request, res: Response) => {
  try {
    const service = servicesFor(req).get('statementBalanceService');
    const id = parseInt(paramString(req.params.id));
    if (isNaN(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid statement balance ID" });
    }

    const statementBalance = await service.getStatementBalanceById(id);
    if (!statementBalance) {
      return res
        .status(404)
        .json({ success: false, message: "Statement balance not found" });
    }

    res.json({ success: true, statementBalance });
  } catch (error) {
    console.error("Error fetching statement balance:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to fetch statement balance" });
  }
});

/** Get the latest statement balance for an account */
router.get(
  "/statement-balances/account/:accountId/latest",
  async (req: Request, res: Response) => {
    try {
      const service = servicesFor(req).get('statementBalanceService');
      const accountId = parseInt(paramString(req.params.accountId));
      if (isNaN(accountId)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid account ID" });
      }

      const statementBalance = await service.getLatestStatementBalance(
        accountId
      );
      if (!statementBalance) {
        return res.status(404).json({
          success: false,
          message: "No statement balance found for this account",
        });
      }

      res.json({ success: true, statementBalance });
    } catch (error) {
      console.error("Error fetching latest statement balance:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch latest statement balance",
      });
    }
  }
);

/** Create a new statement balance */
router.post("/statement-balances", async (req: Request, res: Response) => {
  try {
    const service = servicesFor(req).get('statementBalanceService');
    const { account_id, statement_date, balance, notes } = req.body;

    if (!account_id || !statement_date || balance === undefined) {
      return res.status(400).json({
        success: false,
        message: "Account ID, statement date, and balance are required",
      });
    }

    const data: StatementBalanceInput = {
      account_id: parseInt(account_id),
      statement_date,
      balance: parseFloat(balance),
      notes,
    };

    const result = await service.createStatementBalance(data);

    if (result.success) {
      res.status(201).json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    console.error("Error creating statement balance:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to create statement balance" });
  }
});

/** Update an existing statement balance */
router.put("/statement-balances/:id", async (req: Request, res: Response) => {
  try {
    const service = servicesFor(req).get('statementBalanceService');
    const id = parseInt(paramString(req.params.id));
    if (isNaN(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid statement balance ID" });
    }

    const { statement_date, balance, notes } = req.body;

    const data: Partial<StatementBalanceInput> = {};
    if (statement_date !== undefined) data.statement_date = statement_date;
    if (balance !== undefined) data.balance = parseFloat(balance);
    if (notes !== undefined) data.notes = notes;

    const result = await service.updateStatementBalance(id, data);

    if (result.success) {
      res.json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    console.error("Error updating statement balance:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to update statement balance" });
  }
});

/** Delete a statement balance */
router.delete(
  "/statement-balances/:id",
  async (req: Request, res: Response) => {
    try {
      const service = servicesFor(req).get('statementBalanceService');
      const id = parseInt(paramString(req.params.id));
      if (isNaN(id)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid statement balance ID" });
      }

      const result = await service.deleteStatementBalance(id);

      if (result.success) {
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (error) {
      console.error("Error deleting statement balance:", error);
      res.status(500).json({
        success: false,
        message: "Failed to delete statement balance",
      });
    }
  }
);

export default router;
