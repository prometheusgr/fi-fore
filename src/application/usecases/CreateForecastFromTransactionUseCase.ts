import type { ForecastInput, ForecastItem } from "../../models/Forecast";
import type { Transaction } from "../../models/Transaction";
import type { ForecastService } from "../../services/ForecastService";
import type { TransactionService } from "../../services/TransactionService";
import type { MatchingService, MovedMatchForecast } from "../../services/MatchingService";
import type { ReconciliationService } from "../../services/ReconciliationService";
import { AppError } from "../../errors/AppError";

export interface CreatedForecast {
  item: ForecastItem;
  matched: boolean;
  movedFrom: MovedMatchForecast | null;
}

export class CreateForecastFromTransactionUseCase {
  constructor(
    private readonly forecastService: ForecastService,
    private readonly transactionService: TransactionService,
    private readonly matchingService: MatchingService,
    private readonly reconciliationService: Pick<ReconciliationService, "matchTransactionToForecast">,
  ) {}

  async execute(input: ForecastInput, transactionId?: number): Promise<CreatedForecast> {
    if (transactionId === undefined) {
      return { item: await this.forecastService.createForecastItem(input), matched: false, movedFrom: null };
    }
    const transaction = await this.transactionService.getTransactionById(transactionId);
    const prepared = transaction ? await this.fillFromTransaction(input, transaction) : input;
    return this.forecastService.inTransaction(async () => {
      const item = await this.forecastService.createForecastItem(prepared);
      const movedFrom = await this.matchOrThrow(item.id, transactionId);
      return { item, matched: true, movedFrom };
    });
  }

  // The caller's transaction rolls the new forecast back, so a retry doesn't leave an unmatched duplicate.
  private async matchOrThrow(forecastId: number, transactionId: number): Promise<MovedMatchForecast | null> {
    try {
      return await this.reconciliationService.matchTransactionToForecast(forecastId, transactionId);
    } catch (matchErr) {
      const status = matchErr instanceof AppError ? matchErr.statusCode : 500;
      throw new AppError(status, `couldn't match it to the transaction (${(matchErr as Error).message}), so nothing was saved`);
    }
  }

  // A forecast made from a charge with no start named starts where that charge first recurred (#533).
  private async fillFromTransaction(input: ForecastInput, transaction: Transaction): Promise<ForecastInput> {
    const account_type = input.account_type ?? transaction.account_type?.toLowerCase();
    if (input.target_month) return { ...input, account_type };
    const { category, amount, frequency, notes, forecast_type } = input;
    const { startMonth } = await this.matchingService.suggestForecastStart(
      { category, amount, frequency, notes, account_type, forecast_type },
      transaction.date.slice(0, 7),
    );
    return { ...input, account_type, target_month: startMonth };
  }
}
