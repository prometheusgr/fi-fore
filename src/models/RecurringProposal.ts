export type RecurringFrequency = "monthly" | "quarterly" | "yearly";

export interface RecurringHistoryRow {
  id: number;
  date: string;
  description: string;
  amount: number;
  category: string;
  accountId: number;
  accountName: string;
  accountType: string;
  matched: boolean;
}

export interface RecurringEvidence {
  id: number;
  date: string;
  amount: number;
}

export interface RecurringProposal {
  key: string;
  label: string;
  category: string;
  accountId: number;
  accountName: string;
  accountType: string;
  frequency: RecurringFrequency;
  amount: number;
  startMonth: string;
  evidence: RecurringEvidence[];
  matched: boolean;
}

export interface UnplannedRecurringPart {
  category: string;
  count: number;
  monthly: number;
  categories: string[];
}

export interface UnplannedRecurring {
  count: number;
  monthly: number;
  parts: UnplannedRecurringPart[];
}

export interface RecurringAcceptResult {
  createdIds: number[];
}
