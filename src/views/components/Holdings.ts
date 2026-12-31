import type { InvestmentHolding } from "../../models/InvestmentHolding";
import { escapeHtml, formatMoney } from "../BaseView";

const SHARES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

// "EXM · Example Corp · 108.303 shares · $13,173.98": value only, since the bank sends no cost basis (#2420).
function holdingLine(holding: InvestmentHolding): string {
  const shares = `${SHARES.format(holding.shares)} ${holding.shares === 1 ? "share" : "shares"}`;
  const name = [holding.symbol, holding.description].filter(Boolean).map(escapeHtml).join(" · ") || "Unnamed position";
  return `<li>${name} · ${shares} · <span class="money">${formatMoney(holding.marketValue)}</span></li>`;
}

export function renderHoldings(accountId: number, holdings: InvestmentHolding[]): string {
  if (holdings.length === 0) return "";
  return `<ul class="account-holdings text-muted" data-testid="account-holdings-${accountId}" aria-label="Positions the bank lists">${holdings
    .map(holdingLine)
    .join("")}</ul>`;
}

export function getHoldingsStyles(): string {
  return `
      .account-holdings { list-style: none; margin: var(--space-1) 0 0; padding: 0; font-size: var(--text-xs); }
  `;
}
