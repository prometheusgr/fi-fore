// A transaction's own labels when it has its own set, else its confirmed plan matches' labels (#1141).
export const EFFECTIVE_TRANSACTION_LABELS_SQL = `
  SELECT tl.transaction_id, tl.label_id FROM transaction_labels tl
  UNION
  SELECT rm.transaction_id, fl.label_id
  FROM reconciliation_matches rm
  INNER JOIN forecast_labels fl ON fl.forecast_id = rm.forecast_item_id
  WHERE rm.match_type != 'suggested'
    AND rm.transaction_id NOT IN (SELECT transaction_id FROM transaction_label_sets)`;

/** Condition on alias `t`: the transaction carries the label with this key. */
export const TRANSACTION_HAS_LABEL_SQL = `t.id IN (
  SELECT el.transaction_id FROM (${EFFECTIVE_TRANSACTION_LABELS_SQL}) el
  INNER JOIN labels l ON l.id = el.label_id
  WHERE l.name_key = ?)`;
