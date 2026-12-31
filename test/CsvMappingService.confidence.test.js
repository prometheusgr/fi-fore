const { expect } = require("chai");
const { CsvMappingService } = require("../dist/services/CsvMappingService");

// detectMapping touches no storage, so no repository is needed.
const service = new CsvMappingService(null);
const detect = (lines) => service.detectMapping(lines.join("\n"));

describe("CsvMappingService.detectMapping confidence (#274)", () => {
  it("is confident when headers name the date, description, and amount columns", () => {
    const detected = detect([
      "Date,Account,Description,Category,Tags,Amount",
      '2025-10-13,"360 Checking",Coffee,Restaurants,,-4.50',
      '2025-10-12,"360 Checking",Paycheck,Income,,2000.00',
    ]);

    expect(detected.confident).to.equal(true);
  });

  it("is confident when headers name split Debit and Credit columns (#363)", () => {
    const detected = detect([
      "Date,Description,Debit,Credit",
      "2025-10-13,Coffee,4.50,",
      "2025-10-12,Paycheck,,2000.00",
      "2025-10-11,Groceries,82.10,",
    ]);

    const roleAt = (index) => detected.columns.find((c) => c.index === index)?.role;
    expect(roleAt(2)).to.equal("debit");
    expect(roleAt(3)).to.equal("credit");
    expect(detected.confident).to.equal(true);
  });

  it("keeps a named Amount column as amount when many sample rows are zero or blank (#382)", () => {
    const detected = detect([
      "Date,Description,Amount",
      "2025-10-13,Coffee,-4.50",
      "2025-10-12,Fee waived,0.00",
      "2025-10-11,Pending,",
      "2025-10-10,Adjustment,0.00",
      "2025-10-09,Paycheck,2000.00",
    ]);

    const roleAt = (index) => detected.columns.find((c) => c.index === index)?.role;
    expect(roleAt(2)).to.equal("amount");
    expect(detected.confident).to.equal(true);
  });

  it("is not confident without a header row", () => {
    const detected = detect([
      "2025-10-13,Coffee at the corner shop,-4.50",
      "2025-10-12,Paycheck from employer,2000.00",
    ]);

    expect(detected.confident).to.equal(false);
  });

  it("is not confident when headers are unfamiliar", () => {
    const detected = detect([
      "When,What,How much",
      "2025-10-13,Coffee at the corner shop,-4.50",
      "2025-10-12,Paycheck from employer,2000.00",
    ]);

    expect(detected.confident).to.equal(false);
  });

  it("is not confident when the amount is only guessed from numbers", () => {
    const detected = detect([
      "Date,Description,Ref",
      "2025-10-13,Coffee,10042",
      "2025-10-12,Paycheck,10043",
    ]);

    expect(detected.confident).to.equal(false);
  });

  it("is not confident when no sample date shows which part is the day", () => {
    const detected = detect([
      "Date,Description,Amount",
      "03/02/2026,Coffee,-4.50",
      "04/02/2026,Paycheck,2000.00",
    ]);

    expect(detected.confident).to.equal(false);
  });

  it("is confident when a sample date settles month-first order", () => {
    const detected = detect([
      "Date,Description,Amount",
      "03/02/2026,Coffee,-4.50",
      "03/25/2026,Paycheck,2000.00",
    ]);

    expect(detected.confident).to.equal(true);
  });

  it("is not confident when sample dates disagree on a format", () => {
    const detected = detect([
      "Date,Description,Amount",
      "2025-10-13,Coffee,-4.50",
      "13.10.2025,Paycheck,2000.00",
    ]);

    expect(detected.confident).to.equal(false);
  });
});
