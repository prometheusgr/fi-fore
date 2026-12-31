export interface StatementBalance {
  id: number;
  account_id: number;
  statement_date: string; // Format: YYYY-MM-DD
  balance: number;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface StatementBalanceWithAccount extends StatementBalance {
  account_name?: string;
  account_type?: string;
}

export interface StatementBalanceInput {
  account_id: number;
  statement_date: string;
  balance: number;
  notes?: string;
}
