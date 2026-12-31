const { expect } = require("chai");
const { CsvMappingService } = require("../dist/services/CsvMappingService");

describe("CsvMappingService", () => {
  let service;

  beforeEach(() => {
    // Service with null repository — detection methods don't need DB
    service = new CsvMappingService(null);
  });

  describe("detectMapping", () => {
    it("should detect standard header CSV with date, description, amount", () => {
      const csv = [
        "Date,Description,Amount",
        "2025-01-15,Coffee Shop,-4.50",
        "2025-01-16,Salary,2500.00",
      ].join("\n");

      const result = service.detectMapping(csv);

      expect(result.hasHeaders).to.be.true;
      expect(result.headerRow).to.deep.equal(["Date", "Description", "Amount"]);

      const dateCol = result.columns.find((c) => c.role === "date");
      const descCol = result.columns.find((c) => c.role === "description");
      const amountCol = result.columns.find((c) => c.role === "amount");

      expect(dateCol).to.exist;
      expect(dateCol.index).to.equal(0);
      expect(descCol).to.exist;
      expect(descCol.index).to.equal(1);
      expect(amountCol).to.exist;
      expect(amountCol.index).to.equal(2);
    });

    it("should detect CSV with alternate header names", () => {
      const csv = [
        "Posting Date,Memo,Transaction Amount",
        "2025-01-15,AMAZON.COM,-29.99",
        "2025-01-16,DIRECT DEPOSIT,1500.00",
      ].join("\n");

      const result = service.detectMapping(csv);

      expect(result.hasHeaders).to.be.true;

      const dateCol = result.columns.find((c) => c.role === "date");
      const descCol = result.columns.find((c) => c.role === "description");
      const amountCol = result.columns.find((c) => c.role === "amount");

      expect(dateCol).to.exist;
      expect(dateCol.index).to.equal(0);
      expect(descCol).to.exist;
      expect(descCol.index).to.equal(1);
      expect(amountCol).to.exist;
      expect(amountCol.index).to.equal(2);
    });

    it("should detect split debit/credit columns", () => {
      const csv = [
        "Date,Description,Debit,Credit",
        "2025-01-15,Purchase,50.00,",
        "2025-01-16,Deposit,,100.00",
        "2025-01-17,ATM Withdrawal,200.00,",
      ].join("\n");

      const result = service.detectMapping(csv);

      const debitCol = result.columns.find((c) => c.role === "debit");
      const creditCol = result.columns.find((c) => c.role === "credit");

      expect(debitCol).to.exist;
      expect(debitCol.index).to.equal(2);
      expect(creditCol).to.exist;
      expect(creditCol.index).to.equal(3);
    });

    it("should detect CSV with extra columns (balance, reference)", () => {
      const csv = [
        "Date,Reference,Description,Amount,Balance",
        "2025-01-15,CHK001,Electric Bill,-120.00,5880.00",
        "2025-01-16,DEP002,Paycheck,3000.00,8880.00",
      ].join("\n");

      const result = service.detectMapping(csv);

      const dateCol = result.columns.find((c) => c.role === "date");
      const descCol = result.columns.find((c) => c.role === "description");
      const amountCol = result.columns.find((c) => c.role === "amount");
      const refCol = result.columns.find((c) => c.role === "reference");
      const balCol = result.columns.find((c) => c.role === "balance");

      expect(dateCol.index).to.equal(0);
      expect(refCol.index).to.equal(1);
      expect(descCol.index).to.equal(2);
      expect(amountCol.index).to.equal(3);
      expect(balCol.index).to.equal(4);
    });

    it("should detect MM/DD/YYYY date format", () => {
      const csv = [
        "Date,Description,Amount",
        "01/15/2025,Coffee,-4.50",
        "01/16/2025,Lunch,-12.00",
      ].join("\n");

      const result = service.detectMapping(csv);
      expect(result.dateFormat).to.equal("MM/DD/YYYY");
    });

    it("should detect DD/MM/YYYY when day > 12", () => {
      const csv = [
        "Date,Description,Amount",
        "15/01/2025,Coffee,-4.50",
        "28/01/2025,Lunch,-12.00",
      ].join("\n");

      const result = service.detectMapping(csv);
      expect(result.dateFormat).to.equal("DD/MM/YYYY");
    });

    it("should detect YYYY-MM-DD format", () => {
      const csv = [
        "Date,Description,Amount",
        "2025-01-15,Coffee,-4.50",
        "2025-01-16,Lunch,-12.00",
      ].join("\n");

      const result = service.detectMapping(csv);
      expect(result.dateFormat).to.equal("YYYY-MM-DD");
    });

    it("should handle headerless CSV", () => {
      const csv = [
        "2025-01-15,Coffee Shop Purchase,-4.50",
        "2025-01-16,Monthly Salary Deposit,2500.00",
        "2025-01-17,Grocery Store Visit,-85.20",
      ].join("\n");

      const result = service.detectMapping(csv);

      expect(result.hasHeaders).to.be.false;
      expect(result.headerRow).to.be.null;
      expect(result.skipHeaderRows).to.equal(0);
      expect(result.sampleRows).to.have.length(3);

      const dateCol = result.columns.find((c) => c.role === "date");
      expect(dateCol).to.exist;
      expect(dateCol.index).to.equal(0);
    });

    it("should provide sample rows for preview", () => {
      const csv = [
        "Date,Description,Amount",
        "2025-01-15,Row 1,-4.50",
        "2025-01-16,Row 2,-12.00",
        "2025-01-17,Row 3,-8.00",
      ].join("\n");

      const result = service.detectMapping(csv);
      expect(result.sampleRows).to.have.length(3);
      expect(result.sampleRows[0]).to.deep.equal([
        "2025-01-15",
        "Row 1",
        "-4.50",
      ]);
    });

    it("should throw on empty CSV", () => {
      expect(() => service.detectMapping("")).to.throw("CSV content is empty");
    });

    it("should throw on header-only CSV", () => {
      expect(() => service.detectMapping("Date,Description,Amount")).to.throw(
        "CSV has no data rows"
      );
    });

    it("should handle CSV with category column", () => {
      const csv = [
        "Date,Description,Amount,Category",
        "2025-01-15,Coffee,-4.50,Food",
        "2025-01-16,Salary,2500.00,Income",
      ].join("\n");

      const result = service.detectMapping(csv);

      const catCol = result.columns.find((c) => c.role === "category");
      expect(catCol).to.exist;
      expect(catCol.index).to.equal(3);
    });
  });

  describe("applyMapping", () => {
    it("should transform CSV using a simple mapping", () => {
      const csv = [
        "Date,Description,Amount",
        "2025-01-15,Coffee Shop,-4.50",
        "2025-01-16,Salary,2500.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: 0 + 2, // column index 2
        debit_column: null,
        credit_column: null,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 1,
      };
      // Fix: amount_column should be 2
      mapping.amount_column = 2;

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[0]).to.equal("date,description,amount,account,category");
      expect(lines[1]).to.equal("2025-01-15,Coffee Shop,-4.5,Checking,");
      expect(lines[2]).to.equal("2025-01-16,Salary,2500,Checking,");
    });

    it("should handle split debit/credit columns", () => {
      const csv = [
        "Date,Description,Debit,Credit",
        "2025-01-15,Purchase,50.00,",
        "2025-01-16,Deposit,,100.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: null,
        debit_column: 2,
        credit_column: 3,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[1]).to.equal("2025-01-15,Purchase,-50,Checking,");
      expect(lines[2]).to.equal("2025-01-16,Deposit,100,Checking,");
    });

    it("should invert signs when configured", () => {
      const csv = [
        "Date,Description,Amount",
        "2025-01-15,Purchase,50.00",
        "2025-01-16,Payment,-100.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        invert_sign: true,
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Credit Card");
      const lines = result.split("\n");

      expect(lines[1]).to.equal("2025-01-15,Purchase,-50,Credit Card,");
      expect(lines[2]).to.equal("2025-01-16,Payment,100,Credit Card,");
    });

    it("should normalize MM/DD/YYYY dates to YYYY-MM-DD", () => {
      const csv = [
        "Date,Description,Amount",
        "01/15/2025,Coffee,-4.50",
        "12/31/2025,New Year,-20.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "MM/DD/YYYY",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[1]).to.equal("2025-01-15,Coffee,-4.5,Checking,");
      expect(lines[2]).to.equal("2025-12-31,New Year,-20,Checking,");
    });

    it("should concatenate multiple description columns", () => {
      const csv = [
        "Date,Payee,Memo,Amount",
        "2025-01-15,Amazon,Book Purchase,-29.99",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1, 2],
        amount_column: 3,
        debit_column: null,
        credit_column: null,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[1]).to.equal(
        "2025-01-15,Amazon - Book Purchase,-29.99,Checking,"
      );
    });

    it("should include category when column is specified", () => {
      const csv = [
        "Date,Description,Amount,Category",
        "2025-01-15,Coffee,-4.50,Food & Drink",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        invert_sign: false,
        category_column: 3,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[1]).to.equal(
        "2025-01-15,Coffee,-4.5,Checking,Food & Drink"
      );
    });

    it("should handle headerless CSV with skip_header_rows=0", () => {
      const csv = [
        "2025-01-15,Coffee Shop,-4.50",
        "2025-01-16,Salary,2500.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: 2,
        debit_column: null,
        credit_column: null,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 0,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines).to.have.length(3); // header + 2 data rows
      expect(lines[1]).to.equal("2025-01-15,Coffee Shop,-4.5,Checking,");
    });

    it("should apply type indicator (Debit/Credit text column) to determine sign", () => {
      // Capital One format: positive amounts, Transaction Type says Debit/Credit
      const csv = [
        "Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance",
        "4444,Paper Payment to Sam Example,3/6/2026,Debit,140,3360.5",
        "4444,Deposit from ACME PAYROLL,3/4/2026,Credit,2500.5,3500.5",
        "4444,ATM Withdrawal,3/2/2026,Debit,500,1000",
      ].join("\n");

      const mapping = {
        date_column: 2,
        date_format: "M/D/YYYY",
        description_columns: [1],
        amount_column: 4,
        debit_column: null,
        credit_column: null,
        type_indicator_column: 3,
        invert_sign: false,
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Checking");
      const lines = result.split("\n");

      expect(lines[0]).to.equal("date,description,amount,account,category");
      // Debit = outflow = negative
      expect(lines[1]).to.equal("2026-03-06,Paper Payment to Sam Example,-140,Checking,");
      // Credit = inflow = positive
      expect(lines[2]).to.equal("2026-03-04,Deposit from ACME PAYROLL,2500.5,Checking,");
      // Debit = outflow = negative
      expect(lines[3]).to.equal("2026-03-02,ATM Withdrawal,-500,Checking,");
    });

    it("should let type indicator override invert_sign (type indicator always wins)", () => {
      // type_indicator uses Math.abs so it determines the sign definitively,
      // regardless of invert_sign. invert_sign + type_indicator: type indicator wins.
      const csv = [
        "Date,Description,Type,Amount",
        "2025-01-15,Amazon,Debit,50.00",
        "2025-01-16,Payment,Credit,100.00",
      ].join("\n");

      const mapping = {
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [1],
        amount_column: 3,
        debit_column: null,
        credit_column: null,
        type_indicator_column: 2,
        invert_sign: true, // ignored when type_indicator is present
        category_column: null,
        skip_header_rows: 1,
      };

      const result = service.applyMapping(csv, mapping, "Credit Card");
      const lines = result.split("\n");

      // type_indicator wins: Debit → negative, Credit → positive
      expect(lines[1]).to.equal("2025-01-15,Amazon,-50,Credit Card,");
      expect(lines[2]).to.equal("2025-01-16,Payment,100,Credit Card,");
    });
  });

  describe("parseAmount", () => {
    it("should parse simple numbers", () => {
      expect(service.parseAmount("100.00")).to.equal(100);
      expect(service.parseAmount("-50.25")).to.equal(-50.25);
    });

    it("should handle currency symbols", () => {
      expect(service.parseAmount("$100.00")).to.equal(100);
      expect(service.parseAmount("£50.25")).to.equal(50.25);
      expect(service.parseAmount("€1000")).to.equal(1000);
    });

    it("should handle parenthetical negatives", () => {
      expect(service.parseAmount("(50.00)")).to.equal(-50);
      expect(service.parseAmount("($1,234.56)")).to.equal(-1234.56);
    });

    it("should handle thousands separators", () => {
      expect(service.parseAmount("1,234.56")).to.equal(1234.56);
      expect(service.parseAmount("1,000,000.00")).to.equal(1000000);
    });

    it("should return 0 for empty strings", () => {
      expect(service.parseAmount("")).to.equal(0);
      expect(service.parseAmount("  ")).to.equal(0);
    });
  });

  describe("normalizeDate", () => {
    it("should pass through YYYY-MM-DD", () => {
      expect(service.normalizeDate("2025-01-15", "YYYY-MM-DD")).to.equal(
        "2025-01-15"
      );
    });

    it("should convert MM/DD/YYYY", () => {
      expect(service.normalizeDate("01/15/2025", "MM/DD/YYYY")).to.equal(
        "2025-01-15"
      );
    });

    it("should convert DD/MM/YYYY", () => {
      expect(service.normalizeDate("15/01/2025", "DD/MM/YYYY")).to.equal(
        "2025-01-15"
      );
    });

    it("should convert M/D/YY with century handling", () => {
      expect(service.normalizeDate("1/5/25", "M/D/YY")).to.equal("2025-01-05");
      expect(service.normalizeDate("6/15/99", "M/D/YY")).to.equal(
        "1999-06-15"
      );
    });

    it("should return empty for empty input", () => {
      expect(service.normalizeDate("", "YYYY-MM-DD")).to.equal("");
    });

    it("should convert YYYY/MM/DD", () => {
      expect(service.normalizeDate("2025/01/15", "YYYY/MM/DD")).to.equal(
        "2025-01-15"
      );
    });
  });

  describe("detectDateFormat", () => {
    it("should detect YYYY-MM-DD", () => {
      const result = service.detectDateFormat([
        "2025-01-15",
        "2025-02-20",
        "2025-03-10",
      ]);
      expect(result.format).to.equal("YYYY-MM-DD");
      expect(result.confidence).to.equal(100);
    });

    it("should detect MM/DD/YYYY", () => {
      const result = service.detectDateFormat([
        "01/15/2025",
        "02/20/2025",
        "03/10/2025",
      ]);
      expect(result.format).to.equal("MM/DD/YYYY");
    });

    it("should detect DD/MM/YYYY when first part > 12", () => {
      const result = service.detectDateFormat([
        "15/01/2025",
        "28/02/2025",
        "03/03/2025",
      ]);
      expect(result.format).to.equal("DD/MM/YYYY");
    });
  });

  describe("preamble stripping", () => {
    describe("Strategy 1: Blank-line separator (BofA style)", () => {
      it("should detect real column headers after preamble", () => {
        const csv = [
          "Description,,Summary Amt.",
          "Beginning balance as of 05/05/2026,,0.00",
          "Total credits,,5150.78",
          "Total debits,,-50.63",
          "Ending balance as of 05/08/2026,,5100.15",
          "",
          "Date,Description,Amount,Running Bal.",
          "05/05/2026,Beginning balance as of 05/05/2026,,0.00",
          '05/05/2026,"Online Banking transfer from CHK 1111",5000.00,5000.00',
          '05/06/2026,"Example Bank DES:ACCTVERIFY",.31,5000.31',
          '05/06/2026,"Example Bank DES:ACCTVERIFY",.22,5000.53',
          '05/06/2026,"Example Bank DES:ACCTVERIFY",-.53,5000.00',
          '05/08/2026,"Zelle payment from SAM EXAMPLE",150.25,5150.25',
          '05/08/2026,"Online Scheduled Payment",−50.10,5100.15',
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.hasHeaders).to.be.true;
        expect(result.headerRow).to.deep.equal([
          "Date",
          "Description",
          "Amount",
          "Running Bal.",
        ]);
        expect(result.skipHeaderRows).to.equal(1);

        const dateCol = result.columns.find((c) => c.role === "date");
        const descCol = result.columns.find((c) => c.role === "description");
        const amountCol = result.columns.find((c) => c.role === "amount");
        const balCol = result.columns.find((c) => c.role === "balance");

        expect(dateCol).to.exist;
        expect(dateCol.index).to.equal(0);
        expect(descCol).to.exist;
        expect(descCol.index).to.equal(1);
        expect(amountCol).to.exist;
        expect(amountCol.index).to.equal(2);
        expect(balCol).to.exist;
        expect(balCol.index).to.equal(3);
      });

      it("should use transaction rows as sample rows, not preamble rows", () => {
        const csv = [
          "Description,,Summary Amt.",
          "Beginning balance,,0.00",
          "Total credits,,100.00",
          "",
          "Date,Description,Amount",
          "01/15/2026,Coffee,-4.50",
          "01/16/2026,Salary,2500.00",
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.sampleRows[0][0]).to.equal("01/15/2026");
        expect(result.sampleRows[0]).to.not.include("Beginning balance");
      });

      it("should apply mapping without preamble rows", () => {
        const csv = [
          "Description,,Summary Amt.",
          "Beginning balance,,0.00",
          "",
          "Date,Description,Amount",
          "01/15/2026,Coffee,-4.50",
          "01/16/2026,Salary,2500.00",
        ].join("\n");

        const mapping = {
          date_column: 0,
          date_format: "MM/DD/YYYY",
          description_columns: [1],
          amount_column: 2,
          debit_column: null,
          credit_column: null,
          invert_sign: false,
          category_column: null,
          skip_header_rows: 1,
        };

        const result = service.applyMapping(csv, mapping, "Checking");
        const lines = result.split("\n");

        expect(lines).to.have.length(3); // header + 2 data rows
        expect(lines[1]).to.equal("2026-01-15,Coffee,-4.5,Checking,");
        expect(lines[2]).to.equal("2026-01-16,Salary,2500,Checking,");
      });

      it("should map Running Bal. to balance column", () => {
        const csv = [
          "Date,Description,Amount,Running Bal.",
          "01/15/2026,Coffee,-4.50,1000.00",
        ].join("\n");

        const result = service.detectMapping(csv);
        const balCol = result.columns.find((c) => c.role === "balance");
        expect(balCol).to.exist;
        expect(balCol.index).to.equal(3);
      });
    });

    describe("Strategy 2: Key:Value label rows", () => {
      it("should detect and skip label-style preamble rows", () => {
        const csv = [
          "Account Number:,123456789",
          "Bank:,Chase",
          "Date,Description,Amount",
          "01/15/2026,Grocery,-42.00",
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.headerRow).to.deep.equal(["Date", "Description", "Amount"]);
        expect(result.hasHeaders).to.be.true;

        const dateCol = result.columns.find((c) => c.role === "date");
        expect(dateCol.index).to.equal(0);
      });

      it("should apply mapping after skipping label rows", () => {
        const csv = [
          "Account:,Checking",
          "Date,Description,Amount",
          "01/15/2026,Coffee,-4.50",
        ].join("\n");

        const mapping = {
          date_column: 0,
          date_format: "MM/DD/YYYY",
          description_columns: [1],
          amount_column: 2,
          debit_column: null,
          credit_column: null,
          invert_sign: false,
          category_column: null,
          skip_header_rows: 1,
        };

        const result = service.applyMapping(csv, mapping, "Checking");
        const lines = result.split("\n");

        expect(lines).to.have.length(2); // header + 1 data row
        expect(lines[1]).to.equal("2026-01-15,Coffee,-4.5,Checking,");
      });
    });

    describe("Strategy 3: Heuristic date-based skip", () => {
      it("should skip leading non-date rows", () => {
        const csv = [
          "Account Summary Report",
          "Generated 2026-05-22",
          "Date,Description,Amount",
          "01/15/2026,Coffee,-4.50",
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.headerRow).to.deep.equal(["Date", "Description", "Amount"]);
        expect(result.hasHeaders).to.be.true;
      });

      it("should not strip > 10 leading rows (guard clause)", () => {
        const rows = [];
        for (let i = 0; i < 12; i++) {
          rows.push(`Row ${i}`);
        }
        rows.push("Date,Description,Amount");
        rows.push("01/15/2026,Coffee,-4.50");
        const csv = rows.join("\n");

        // With 11 non-date rows before transaction data,
        // the guard should prevent stripping (only strips ≤10)
        // So the detector will see "Row 0" as the header, which won't be recognized
        const result = service.detectMapping(csv);
        expect(result.hasHeaders).to.be.false;
      });
    });

    describe("Regression: existing behavior unchanged", () => {
      it("should not affect standard single-section CSV", () => {
        const csv = [
          "Date,Description,Amount",
          "2025-01-01,Coffee,-4.50",
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.hasHeaders).to.be.true;
        expect(result.headerRow).to.deep.equal(["Date", "Description", "Amount"]);
        expect(result.skipHeaderRows).to.equal(1);
      });

      it("should not affect headerless CSV", () => {
        const csv = [
          "2025-01-15,Coffee Shop,-4.50",
          "2025-01-16,Salary,2500.00",
        ].join("\n");

        const result = service.detectMapping(csv);
        expect(result.hasHeaders).to.be.false;
        expect(result.skipHeaderRows).to.equal(0);
      });
    });
  });
});
