export interface CsvColumnMapping {
  id: number;
  account_id: number | null;
  mapping_name: string;
  date_column: number;
  date_format: string;
  description_columns: number[];
  amount_column: number | null;
  debit_column: number | null;
  credit_column: number | null;
  type_indicator_column: number | null;
  invert_sign: boolean;
  category_column: number | null;
  balance_column: number | null;
  skip_header_rows: number;
  // Optional so single-account callers can omit them; reads always fill them.
  account_column?: number | null;
  /** CSV account value -> account id */
  account_value_matches?: Record<string, number>;
  created_at?: string;
  updated_at?: string;
}

export interface CsvColumnMappingRow {
  id: number;
  account_id: number | null;
  mapping_name: string;
  date_column: number;
  date_format: string;
  description_columns: string;
  amount_column: number | null;
  debit_column: number | null;
  credit_column: number | null;
  type_indicator_column: number | null;
  invert_sign: boolean;
  category_column: number | null;
  balance_column: number | null;
  skip_header_rows: number;
  account_column: number | null;
  account_value_matches: string;
  created_at?: string;
  updated_at?: string;
}

export interface ColumnDetection {
  index: number;
  role: ColumnRole;
  confidence: number;
  header?: string;
}

export type ColumnRole =
  | "date"
  | "account"
  | "description"
  | "amount"
  | "debit"
  | "credit"
  | "type_indicator"
  | "category"
  | "balance"
  | "reference"
  | "skip";

export interface DetectedMapping {
  columns: ColumnDetection[];
  dateFormat: string;
  dateFormatConfidence: number;
  hasHeaders: boolean;
  skipHeaderRows: number;
  sampleRows: string[][];
  headerRow: string[] | null;
  invertSign: boolean;
  /** Detection is sure enough that the mapping step can collapse to a summary. */
  confident: boolean;
}
