import { isCalendarDate } from "../utils/dateUtils";
import {
  CsvColumnMapping,
  ColumnDetection,
  ColumnRole,
  DetectedMapping,
} from "../models/CsvColumnMapping";
import { Account } from "../models/Account";
import { CsvColumnMappingRepository } from "../repositories/CsvColumnMappingRepository";
import { parseCsvLine, escapeCsvField } from "../utils/csvUtils";

// Exact header names score 90 and date patterns 80; partial header names and data-only text or amount guesses score 70 or less.
const MIN_CONFIDENT_COLUMN_SCORE = 80;

const KNOWN_HEADERS: Record<string, string[]> = {
  date: [
    "date",
    "transaction date",
    "posting date",
    "post date",
    "trans date",
    "effective date",
    "value date",
    "trade date",
    "settlement date",
  ],
  account: ["account", "account name"],
  description: [
    "description",
    "memo",
    "details",
    "narrative",
    "particulars",
    "payee",
    "name",
    "transaction description",
    "merchant",
    "merchant name",
  ],
  amount: ["amount", "transaction amount", "sum", "value", "net amount"],
  debit: [
    "debit",
    "debit amount",
    "withdrawal",
    "money out",
    "charge",
    "withdrawals",
  ],
  credit: [
    "credit",
    "credit amount",
    "deposit",
    "money in",
    "payment",
    "deposits",
  ],
  balance: [
    "balance",
    "running balance",
    "available balance",
    "closing balance",
    "ledger balance",
    "running bal.",
  ],
  type_indicator: [
    "transaction type",
    "type",
    "trans type",
    "dr/cr",
    "dr cr",
    "debit/credit",
  ],
  category: ["category"],
  reference: [
    "reference",
    "ref",
    "check number",
    "cheque number",
    "check no",
    "confirmation",
  ],
};

// "Account Number" / "Account Type" columns are single-account metadata, not routing.
const EXACT_HEADER_ONLY_ROLES = new Set(["account"]);

const DATE_FORMATS: { pattern: RegExp; format: string; priority: number }[] = [
  { pattern: /^\d{4}-\d{2}-\d{2}$/, format: "YYYY-MM-DD", priority: 1 },
  { pattern: /^\d{4}\/\d{2}\/\d{2}$/, format: "YYYY/MM/DD", priority: 1 },
  { pattern: /^\d{2}\/\d{2}\/\d{4}$/, format: "MM/DD/YYYY", priority: 2 },
  { pattern: /^\d{2}-\d{2}-\d{4}$/, format: "MM-DD-YYYY", priority: 2 },
  { pattern: /^\d{1,2}\/\d{1,2}\/\d{4}$/, format: "M/D/YYYY", priority: 3 },
  { pattern: /^\d{1,2}\/\d{1,2}\/\d{2}$/, format: "M/D/YY", priority: 4 },
];

export class CsvMappingService {
  constructor(private repository: CsvColumnMappingRepository) {}

  async getMappingForAccount(
    accountId: number,
  ): Promise<CsvColumnMapping | null> {
    return this.repository.getByAccountId(accountId);
  }

  async getMappingById(id: number): Promise<CsvColumnMapping | null> {
    return this.repository.getById(id);
  }

  async getAllMappings(): Promise<CsvColumnMapping[]> {
    return this.repository.getAll();
  }

  async saveMapping(
    mapping: Omit<CsvColumnMapping, "id" | "created_at" | "updated_at">,
  ): Promise<number> {
    return this.repository.save(mapping);
  }

  async updateMapping(
    id: number,
    mapping: Partial<
      Omit<CsvColumnMapping, "id" | "created_at" | "updated_at">
    >,
  ): Promise<void> {
    return this.repository.update(id, mapping);
  }

  async deleteMapping(id: number): Promise<void> {
    return this.repository.delete(id);
  }

  private stripPreamble(csvContent: string): string {
    const lines = csvContent.split(/\r?\n/);

    // Strategy 1: Blank-line separator (BofA style)
    const blankIdx = lines.findIndex((l) => l.trim() === "");
    if (blankIdx !== -1) {
      const afterLines = lines
        .slice(blankIdx + 1)
        .filter((l) => l.trim().length > 0);
      if (afterLines.length > 0) {
        const firstAfter = parseCsvLine(afterLines[0]).map((c) =>
          c.toLowerCase().trim(),
        );
        const headerKeywords = [
          "date",
          "description",
          "amount",
          "debit",
          "credit",
          "balance",
        ];
        const looksLikeHeader = firstAfter.some((cell) =>
          headerKeywords.some((k) => cell.includes(k)),
        );
        if (looksLikeHeader) {
          return afterLines.join("\n");
        }
      }
    }

    // Strategy 2: Key:Value label rows (label rows with ≤3 columns, containing labels with ":" or "Label,Value" pattern)
    let idx = 0;
    const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
    while (idx < nonEmptyLines.length) {
      const row = parseCsvLine(nonEmptyLines[idx]);
      const populatedCount = row.filter((c) => c.trim().length > 0).length;

      // If row has > 3 populated cells, stop
      if (populatedCount > 3) break;

      // Check if this row looks like a label row: contains a colon (key:value pattern)
      const hasColonPattern = row.some((cell) => cell.includes(":"));
      const hasDateValue = row.some((cell) => this.looksLikeDate(cell.trim()));

      // Only treat as label row if it has a colon AND no dates
      if (hasColonPattern && !hasDateValue && populatedCount <= 3) {
        idx++;
      } else {
        break;
      }
    }

    if (idx > 0) {
      return nonEmptyLines.slice(idx).join("\n");
    }

    // Strategy 3: Heuristic skip - consecutive rows with no date-shaped values
    // BUT: only skip if the first row doesn't look like a header
    const allLines = lines.filter((l) => l.trim().length > 0);
    if (allLines.length > 0) {
      const firstRow = parseCsvLine(allLines[0]).map((c) =>
        c.toLowerCase().trim(),
      );
      const headerKeywords = [
        "date",
        "posting date",
        "description",
        "amount",
        "debit",
        "credit",
        "balance",
        "memo",
        "payee",
        "transaction date",
      ];
      const firstRowLooksLikeHeader = firstRow.some((cell) =>
        headerKeywords.some((k) => cell.includes(k)),
      );

      // Only try Strategy 3 if the first row doesn't look like a header
      if (!firstRowLooksLikeHeader) {
        let nonDateRowCount = 0;
        let stopIdx = 0;

        for (let i = 0; i < allLines.length && i < 20; i++) {
          const row = parseCsvLine(allLines[i]);
          const hasAnyDate = row.some((cell) =>
            this.looksLikeDate(cell.trim()),
          );

          // Check if this row looks like a header (stop before processing it)
          const rowLowercased = row.map((c) => c.toLowerCase().trim());
          const rowLooksLikeHeader = rowLowercased.some((cell) =>
            headerKeywords.some((k) => cell.includes(k)),
          );

          if (!hasAnyDate && !rowLooksLikeHeader) {
            nonDateRowCount++;
          } else if (nonDateRowCount >= 2 && !rowLooksLikeHeader) {
            // Found transaction data (dates) after non-date rows
            stopIdx = nonDateRowCount;
            break;
          } else if (rowLooksLikeHeader && nonDateRowCount >= 2) {
            // Found a header row after non-date rows — skip the non-date rows
            stopIdx = nonDateRowCount;
            break;
          } else {
            nonDateRowCount = 0;
          }
        }

        if (stopIdx > 0 && stopIdx <= 10) {
          return allLines.slice(stopIdx).join("\n");
        }
      }
    }

    return csvContent;
  }

  private looksLikeDate(value: string): boolean {
    if (!value) return false;
    return DATE_FORMATS.some((f) => f.pattern.test(value));
  }

  detectMapping(csvContent: string): DetectedMapping {
    csvContent = this.stripPreamble(csvContent);
    const lines = csvContent
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    if (lines.length === 0) {
      throw new Error("CSV content is empty");
    }

    const parsedLines = lines.map((line) => parseCsvLine(line));
    const firstRow = parsedLines[0];

    const hasHeaders = this.detectHeaders(firstRow);
    const headerRow = hasHeaders ? firstRow : null;
    const dataRows = hasHeaders ? parsedLines.slice(1) : parsedLines;
    const sampleRows = dataRows.slice(0, 5);

    if (sampleRows.length === 0) {
      throw new Error("CSV has no data rows");
    }

    const columnCount = firstRow.length;
    const columns: ColumnDetection[] = [];

    // Score each column for each role
    const scores = this.scoreColumns(columnCount, headerRow, sampleRows);

    // Assign roles greedily by highest confidence
    const assigned = new Set<number>();
    const assignedRoles = new Set<ColumnRole>();

    // Sort all scores by confidence descending
    const allScores: { index: number; role: ColumnRole; confidence: number }[] =
      [];
    for (let i = 0; i < columnCount; i++) {
      for (const [role, confidence] of Object.entries(scores[i])) {
        if (confidence > 0) {
          allScores.push({
            index: i,
            role: role as ColumnRole,
            confidence,
          });
        }
      }
    }
    allScores.sort((a, b) => b.confidence - a.confidence);

    // Allow multiple description columns
    for (const score of allScores) {
      if (assigned.has(score.index)) continue;
      if (assignedRoles.has(score.role) && score.role !== "description")
        continue;

      // Don't assign both amount and debit/credit
      if (
        score.role === "amount" &&
        (assignedRoles.has("debit") || assignedRoles.has("credit"))
      )
        continue;
      if (
        (score.role === "debit" || score.role === "credit") &&
        assignedRoles.has("amount")
      )
        continue;

      columns.push({
        index: score.index,
        role: score.role,
        confidence: score.confidence,
        header: headerRow ? headerRow[score.index] : undefined,
      });
      assigned.add(score.index);
      assignedRoles.add(score.role);
    }

    // Mark unassigned columns as skip
    for (let i = 0; i < columnCount; i++) {
      if (!assigned.has(i)) {
        columns.push({
          index: i,
          role: "skip",
          confidence: 0,
          header: headerRow ? headerRow[i] : undefined,
        });
      }
    }

    columns.sort((a, b) => a.index - b.index);

    // Detect date format from the date column
    const dateCol = columns.find((c) => c.role === "date");
    const dateFormat = dateCol
      ? this.detectDateFormat(sampleRows.map((row) => row[dateCol.index]))
      : { format: "YYYY-MM-DD", confidence: 0 };

    // Detect if signs should be inverted
    const amountCol = columns.find((c) => c.role === "amount");
    const invertSign = amountCol
      ? this.detectInvertSign(sampleRows.map((row) => row[amountCol.index]))
      : false;

    return {
      columns,
      dateFormat: dateFormat.format,
      dateFormatConfidence: dateFormat.confidence,
      hasHeaders,
      skipHeaderRows: hasHeaders ? 1 : 0,
      sampleRows,
      headerRow,
      invertSign,
      confident:
        hasHeaders &&
        dateCol !== undefined &&
        this.hasConfidentCoreRoles(columns) &&
        dateFormat.confidence === 100 &&
        !this.isDayMonthAmbiguous(
          dateFormat.format,
          sampleRows.map((row) => row[dateCol.index]),
        ),
    };
  }

  /** The mapping a detection describes, in the shape applyMapping and saveMapping take. */
  mappingFromDetection(
    detected: DetectedMapping,
  ): Omit<CsvColumnMapping, "id" | "account_id" | "mapping_name" | "created_at" | "updated_at"> {
    const columnFor = (role: ColumnRole) =>
      detected.columns.find((c) => c.role === role)?.index ?? null;
    return {
      date_column: columnFor("date") ?? 0,
      date_format: detected.dateFormat,
      description_columns: detected.columns
        .filter((c) => c.role === "description")
        .map((c) => c.index),
      amount_column: columnFor("amount"),
      debit_column: columnFor("debit"),
      credit_column: columnFor("credit"),
      type_indicator_column: columnFor("type_indicator"),
      invert_sign: detected.invertSign,
      category_column: columnFor("category"),
      balance_column: columnFor("balance"),
      skip_header_rows: detected.skipHeaderRows,
      account_column: columnFor("account"),
    };
  }

  // Month-first was picked by default when no sample shows which part is the day.
  private isDayMonthAmbiguous(format: string, values: string[]): boolean {
    if (!/^M{1,2}[/-]D/.test(format)) return false;
    return !values.some((v) => parseInt(v.trim().split(/[/-]/)[1], 10) > 12);
  }

  /** Date, description, and money (amount, or debit and credit) each found by a strong signal. */
  private hasConfidentCoreRoles(columns: ColumnDetection[]): boolean {
    const strong = (role: ColumnRole) =>
      columns.some((c) => c.role === role && c.confidence >= MIN_CONFIDENT_COLUMN_SCORE);
    return (
      strong("date") &&
      strong("description") &&
      (strong("amount") || (strong("debit") && strong("credit")))
    );
  }

  applyMapping(
    csvContent: string,
    mapping: Pick<
      CsvColumnMapping,
      | "date_column"
      | "date_format"
      | "description_columns"
      | "amount_column"
      | "debit_column"
      | "credit_column"
      | "type_indicator_column"
      | "invert_sign"
      | "category_column"
      | "balance_column"
      | "skip_header_rows"
    > &
      Partial<Pick<CsvColumnMapping, "account_column">>,
    accountName: string,
    accountNamesByValue?: Map<string, string>,
  ): string {
    return this.applyMappingWithReport(
      csvContent,
      mapping,
      accountName,
      accountNamesByValue,
    ).csvContent;
  }

  /**
   * Same mapping, plus the rows it had to drop.
   *
   * A row is dropped when its date does not parse or its amount is not a number.
   * Legacy imports let those go quietly; first run (#508) refuses the file and
   * names them instead, so nothing is ever half-imported without being said.
   */
  applyMappingWithReport(
    csvContent: string,
    mapping: Pick<
      CsvColumnMapping,
      | "date_column"
      | "date_format"
      | "description_columns"
      | "amount_column"
      | "debit_column"
      | "credit_column"
      | "type_indicator_column"
      | "invert_sign"
      | "category_column"
      | "balance_column"
      | "skip_header_rows"
    > &
      Partial<Pick<CsvColumnMapping, "account_column">>,
    accountName: string,
    accountNamesByValue?: Map<string, string>,
  ): { csvContent: string; skipped: Array<{ row: number; reason: string }> } {
    csvContent = this.stripPreamble(csvContent);
    const lines = csvContent
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    const dataLines = lines.slice(mapping.skip_header_rows);
    const skipped: Array<{ row: number; reason: string }> = [];
    const hasBalance = mapping.balance_column != null;
    const outputLines = [
      hasBalance
        ? "date,description,amount,account,category,balance"
        : "date,description,amount,account,category",
    ];

    for (const [lineIndex, line] of dataLines.entries()) {
      const cols = parseCsvLine(line);

      const rawDate = cols[mapping.date_column] || "";
      const date = this.normalizeDate(rawDate, mapping.date_format);

      const description = mapping.description_columns
        .map((i) => (cols[i] || "").trim())
        .filter((s) => s.length > 0)
        .join(" - ");

      let amount: number;
      if (mapping.amount_column !== null) {
        amount = this.parseAmount(cols[mapping.amount_column] || "0");
      } else if (
        mapping.debit_column !== null &&
        mapping.credit_column !== null
      ) {
        const debit = this.parseAmount(cols[mapping.debit_column] || "0");
        const credit = this.parseAmount(cols[mapping.credit_column] || "0");
        amount = credit - debit;
      } else {
        amount = 0;
      }

      if (mapping.invert_sign) {
        amount = -amount;
      }

      // Apply type indicator (e.g. Capital One: "Debit" = outflow, "Credit" = inflow)
      if (mapping.type_indicator_column != null) {
        const typeValue = (cols[mapping.type_indicator_column] || "")
          .trim()
          .toLowerCase();
        if (typeValue === "debit") {
          amount = -Math.abs(amount);
        } else if (typeValue === "credit") {
          amount = Math.abs(amount);
        }
      }

      const category =
        mapping.category_column !== null
          ? (cols[mapping.category_column] || "").trim()
          : "";

      if (!date || isNaN(amount)) {
        skipped.push({
          row: mapping.skip_header_rows + lineIndex + 1,
          reason: !date
            ? `"${rawDate}" is not a ${mapping.date_format} date`
            : `"${cols[mapping.amount_column ?? mapping.debit_column ?? 0] ?? ""}" is not an amount`,
        });
        continue;
      }

      const fields = [
        isCalendarDate(date) ? date : rawDate.trim(),
        description,
        String(amount),
        this.rowAccountName(cols, mapping, accountName, accountNamesByValue),
        category,
      ];
      if (hasBalance) {
        const balance = this.parseAmount(cols[mapping.balance_column!] || "0");
        fields.push(String(balance));
      }
      outputLines.push(fields.map(escapeCsvField).join(","));
    }

    return { csvContent: outputLines.join("\n"), skipped };
  }

  private rowAccountName(
    cols: string[],
    mapping: Partial<Pick<CsvColumnMapping, "account_column">>,
    accountName: string,
    accountNamesByValue?: Map<string, string>,
  ): string {
    if (mapping.account_column == null) return accountName;
    const value = (cols[mapping.account_column] || "").trim();
    return accountNamesByValue?.get(value) ?? value;
  }

  extractAccountValues(
    csvContent: string,
    mapping: Pick<
      CsvColumnMapping,
      "account_column" | "skip_header_rows" | "date_column" | "date_format"
    >,
  ): string[] {
    if (mapping.account_column == null) return [];
    const values = new Set<string>();
    const lines = this.stripPreamble(csvContent)
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .slice(mapping.skip_header_rows);
    for (const line of lines) {
      const cols = parseCsvLine(line);
      // Same rows applyMapping keeps; footer/summary rows have no date.
      if (!this.normalizeDate(cols[mapping.date_column] || "", mapping.date_format)) continue;
      values.add((cols[mapping.account_column] || "").trim());
    }
    return [...values];
  }

  /** Saved match first (if that account still exists), then exact account name. */
  resolveAccountValues(
    values: string[],
    matches: Record<string, number>,
    accounts: Pick<Account, "id" | "name">[],
  ): {
    names: Map<string, string>;
    matches: Record<string, number>;
    accountIds: number[];
    unmatched: string[];
  } {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const byName = new Map(
      accounts.map((a) => [a.name.trim().toLowerCase(), a]),
    );
    const names = new Map<string, string>();
    const resolved: Record<string, number> = {};
    const accountIds = new Set<number>();
    const unmatched: string[] = [];
    for (const value of values) {
      const account =
        byId.get(matches[value]) ?? byName.get(value.trim().toLowerCase());
      if (account) {
        names.set(value, account.name);
        resolved[value] = account.id;
        accountIds.add(account.id);
      } else {
        unmatched.push(value);
      }
    }
    return {
      names,
      matches: resolved,
      accountIds: [...accountIds],
      unmatched,
    };
  }

  /** The saved multi-account mapping that already knows most of this file's account values. */
  async findMultiAccountMapping(
    csvContent: string,
    layout: Partial<Pick<CsvColumnMapping, "account_column" | "date_column">> = {},
  ): Promise<CsvColumnMapping | null> {
    let best: CsvColumnMapping | null = null;
    let bestOverlap = 0;
    for (const mapping of await this.repository.getMultiAccountMappings()) {
      if (layout.account_column != null && layout.account_column !== mapping.account_column) continue;
      if (layout.date_column != null && layout.date_column !== mapping.date_column) continue;
      const overlap = this.extractAccountValues(csvContent, mapping).filter(
        (v) => v in (mapping.account_value_matches ?? {}),
      ).length;
      if (overlap > bestOverlap) {
        best = mapping;
        bestOverlap = overlap;
      }
    }
    return best;
  }

  /** A saved mapping fits when every column it names exists and its date column looks like dates here. */
  mappingFitsDetection(mapping: CsvColumnMapping, detected: DetectedMapping): boolean {
    const width = detected.sampleRows[0]?.length ?? 0;
    const used = [
      mapping.date_column,
      ...mapping.description_columns,
      mapping.amount_column,
      mapping.debit_column,
      mapping.credit_column,
      mapping.type_indicator_column,
      mapping.category_column,
      mapping.balance_column,
      mapping.account_column,
    ].filter((i): i is number => i != null);
    if (used.some((i) => i >= width)) return false;
    return detected.columns.find((c) => c.index === mapping.date_column)?.role === "date";
  }

  private detectHeaders(firstRow: string[]): boolean {
    let headerScore = 0;
    let dataScore = 0;

    for (const cell of firstRow) {
      const lower = cell.toLowerCase().trim();

      // Check if it matches a known header
      for (const headers of Object.values(KNOWN_HEADERS)) {
        if (headers.includes(lower)) {
          headerScore += 2;
          break;
        }
      }

      // Check if it looks like data (number or date)
      if (/^-?[\d,]+\.?\d*$/.test(cell.replace(/[$£€]/g, ""))) {
        dataScore += 1;
      }
      if (DATE_FORMATS.some((f) => f.pattern.test(cell))) {
        dataScore += 1;
      }
    }

    return headerScore > dataScore;
  }

  private scoreColumns(
    columnCount: number,
    headerRow: string[] | null,
    sampleRows: string[][],
  ): Record<string, number>[] {
    const scores: Record<string, number>[] = Array.from(
      { length: columnCount },
      () => ({}),
    );

    for (let i = 0; i < columnCount; i++) {
      const values = sampleRows
        .map((row) => row[i])
        .filter((v) => v !== undefined);

      // Header-based scoring
      if (headerRow) {
        const header = headerRow[i].toLowerCase().trim();
        for (const [role, knownHeaders] of Object.entries(KNOWN_HEADERS)) {
          if (knownHeaders.includes(header)) {
            scores[i][role] = 90;
          } else if (
            !EXACT_HEADER_ONLY_ROLES.has(role) &&
            knownHeaders.some((h) => header.includes(h))
          ) {
            scores[i][role] = 70;
          }
        }
      }

      // Data-based scoring
      const dateScore = this.scoreDateColumn(values);
      const numericScore = this.scoreNumericColumn(values);
      const textScore = this.scoreTextColumn(values);

      // Only upgrade, don't downgrade header-based scores
      if (dateScore > (scores[i]["date"] || 0)) {
        scores[i]["date"] = dateScore;
      }

      if (numericScore > 30) {
        const headerNamesAmount = Boolean(scores[i]["amount"]);
        if (!headerNamesAmount) scores[i]["amount"] = numericScore;
        if (!scores[i]["debit"]) scores[i]["debit"] = numericScore * 0.5;
        if (!scores[i]["credit"]) scores[i]["credit"] = numericScore * 0.5;

        // Check for split debit/credit pattern (many empty/zero values)
        const emptyCount = values.filter(
          (v) =>
            !v || v.trim() === "" || v.trim() === "0" || v.trim() === "0.00",
        ).length;
        if (emptyCount > values.length * 0.3) {
          scores[i]["debit"] = Math.max(scores[i]["debit"], numericScore * 0.8);
          scores[i]["credit"] = Math.max(scores[i]["credit"], numericScore * 0.8);
          if (!headerNamesAmount) scores[i]["amount"] = numericScore * 0.3;
        }
      }

      if (textScore > (scores[i]["description"] || 0) && dateScore < 30) {
        scores[i]["description"] = textScore;
      }

      // Data-based scoring for type_indicator: column predominantly contains "Debit"/"Credit"
      const typeIndicatorScore = this.scoreTypeIndicatorColumn(values);
      if (typeIndicatorScore > (scores[i]["type_indicator"] || 0)) {
        scores[i]["type_indicator"] = typeIndicatorScore;
      }
    }

    return scores;
  }

  private scoreDateColumn(values: string[]): number {
    if (values.length === 0) return 0;

    let matches = 0;
    for (const value of values) {
      if (DATE_FORMATS.some((f) => f.pattern.test(value.trim()))) {
        matches++;
      }
    }

    const ratio = matches / values.length;
    return ratio > 0.8 ? 80 : ratio > 0.5 ? 60 : ratio > 0.2 ? 30 : 0;
  }

  private scoreNumericColumn(values: string[]): number {
    if (values.length === 0) return 0;

    let matches = 0;
    for (const value of values) {
      const cleaned = value
        .trim()
        .replace(/[$£€,\s]/g, "")
        .replace(/^\((.+)\)$/, "-$1");
      if (/^-?\d+\.?\d*$/.test(cleaned) || cleaned === "") {
        matches++;
      }
    }

    const ratio = matches / values.length;
    return ratio > 0.8 ? 70 : ratio > 0.5 ? 50 : 0;
  }

  private scoreTextColumn(values: string[]): number {
    if (values.length === 0) return 0;

    let totalLength = 0;
    let nonEmpty = 0;
    for (const value of values) {
      if (value.trim().length > 0) {
        totalLength += value.trim().length;
        nonEmpty++;
      }
    }

    if (nonEmpty === 0) return 0;

    const avgLength = totalLength / nonEmpty;
    // Description columns tend to be longer text
    if (avgLength > 15) return 60;
    if (avgLength > 8) return 40;
    if (avgLength > 3) return 20;
    return 0;
  }

  private scoreTypeIndicatorColumn(values: string[]): number {
    if (values.length === 0) return 0;

    let matches = 0;
    for (const value of values) {
      const lower = value.trim().toLowerCase();
      if (lower === "debit" || lower === "credit") {
        matches++;
      }
    }

    const ratio = matches / values.length;
    return ratio > 0.8 ? 95 : ratio > 0.5 ? 75 : 0;
  }

  detectDateFormat(values: string[]): {
    format: string;
    confidence: number;
  } {
    const formatCounts: Record<string, number> = {};

    for (const value of values) {
      const trimmed = value.trim();
      for (const { pattern, format } of DATE_FORMATS) {
        if (pattern.test(trimmed)) {
          formatCounts[format] = (formatCounts[format] || 0) + 1;
        }
      }
    }

    let bestFormat = "YYYY-MM-DD";
    let bestCount = 0;

    for (const [format, count] of Object.entries(formatCounts)) {
      if (count > bestCount) {
        bestCount = count;
        bestFormat = format;
      }
    }

    // For MM/DD vs DD/MM ambiguity, check if any day > 12
    if (bestFormat === "MM/DD/YYYY" || bestFormat === "M/D/YYYY") {
      const hasHighDay = values.some((v) => {
        const parts = v.trim().split(/[/-]/);
        return parts.length >= 2 && parseInt(parts[0], 10) > 12;
      });
      if (hasHighDay) {
        bestFormat = bestFormat.replace("MM/DD", "DD/MM").replace("M/D", "D/M");
      }
    }

    const confidence =
      values.length > 0 ? (bestCount / values.length) * 100 : 0;
    return { format: bestFormat, confidence };
  }

  normalizeDate(value: string, format: string): string {
    const trimmed = value.trim();
    if (!trimmed) return "";

    const parts = trimmed.split(/[/-]/);
    if (parts.length < 3) return "";

    let year: string, month: string, day: string;

    switch (format) {
      case "YYYY-MM-DD":
      case "YYYY/MM/DD":
        year = parts[0];
        month = parts[1];
        day = parts[2];
        break;
      case "MM/DD/YYYY":
      case "MM-DD-YYYY":
      case "M/D/YYYY":
        month = parts[0];
        day = parts[1];
        year = parts[2];
        break;
      case "DD/MM/YYYY":
      case "DD-MM-YYYY":
      case "D/M/YYYY":
        day = parts[0];
        month = parts[1];
        year = parts[2];
        break;
      case "M/D/YY":
        month = parts[0];
        day = parts[1];
        year = parseInt(parts[2], 10) > 50 ? `19${parts[2]}` : `20${parts[2]}`;
        break;
      default:
        return trimmed;
    }

    return `${year.padStart(4, "20")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  parseAmount(value: string): number {
    if (!value || value.trim() === "") return 0;

    let cleaned = value.trim();

    // Handle parenthetical negatives: (50.00) → -50.00
    const parenMatch = cleaned.match(/^\((.+)\)$/);
    if (parenMatch) {
      cleaned = "-" + parenMatch[1];
    }

    // Remove currency symbols and thousands separators
    cleaned = cleaned.replace(/[$£€]/g, "").replace(/,/g, "");

    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num;
  }

  private detectInvertSign(_values: string[]): boolean {
    // If most amounts are positive, this might be a credit card statement
    // where charges show as positive. Don't auto-invert — let user decide.
    return false;
  }
}
