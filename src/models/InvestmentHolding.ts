/** A position an investment account's bank lists, as of its last sync (#2420). */
export interface InvestmentHolding {
  accountId: number;
  symbol: string;
  description: string;
  shares: number;
  marketValue: number;
  currency: string;
}
