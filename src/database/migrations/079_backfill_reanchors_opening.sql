-- Migration 079: history a SimpleFIN backfill added moves the bank's opening, not the balance (#1971)
-- The opening was backed out of the bank's first balance, which already held that older history,
-- so the account read the backfilled rows' net apart from the bank. Gives each opening those rows
-- once; from here the backfill does it as it imports. A statement-anchored account is left alone.
-- Backfilled: a SimpleFIN row stored after the opening and dated over 90 days before its day. A
-- re-sync reaches only 30 days back, so a pending charge that posted later is never one.

UPDATE bank_balance_snapshots
SET opening_balance = ROUND(opening_balance - (
  SELECT COALESCE(SUM(t.amount), 0) FROM transactions t
  WHERE t.account_id = bank_balance_snapshots.account_id
    AND t.external_id IS NOT NULL
    AND t.date < date(bank_balance_snapshots.balance_date, '-90 days')
    AND datetime(t.created_at) > datetime(bank_balance_snapshots.created_at)
), 2)
WHERE opening_balance IS NOT NULL
  AND id = (SELECT o.id FROM bank_balance_snapshots o
            WHERE o.account_id = bank_balance_snapshots.account_id AND o.opening_balance IS NOT NULL
            ORDER BY o.balance_date LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM statement_balances sb WHERE sb.account_id = bank_balance_snapshots.account_id);
